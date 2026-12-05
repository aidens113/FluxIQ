// The limits one evidence-guided Flow Bootstrap runs its loop under.
//
// The loop used to be capped at `min(calls, 8)` iterations with a default of
// four, and seven tool calls, and after that at a declared call count: 26
// decisions by default, which the Week 2 realistic builds reached while still
// making progress and ended `evidence_iteration_limit` with no Flow written
// (`run-mubs2sme-75efe4a4`, `run-mubri4yg-10d01258`). The standing decision is
// that a build iterates while it makes progress and stops on a bound that
// means something. So the loop is handed the run's own bounds as its `budget`
// -- the resolver's token budget and the run's purse (its budget, held lower only by a
// Flow's chosen limit and the Lab's test ceiling: `../../answer-first/attempt-purse/budget-usd.ts`;
// the model setup names no money, t1146) -- and works out from what it has actually spent how many
// decisions it has left, tells the model so on every decision, and offers its
// last one only completion (`runtime/llm/loop-budget.ts`).
//
// **No count of calls bounds a build (t1056).** The resolver's `maxCallsPerRun`
// was the loop's backstop and a count the whole build, repairs included, was
// held to, and a build that circled ended "at its limit of 12 model calls" with
// money left (t1049's continuation test). A purse is dollars, never a count of
// calls (user, 2026-11-24: "THERE SHOULDNT BE ANY ARBITRARY FUCKING CALL LIMIT
// THAT RANDOMLY JUST RESETS EVERYTHING"), so the count is no longer read here:
// a build ends with its result, its purse or its tokens, a person's Stop, or
// loop detection's decision.
//
// **No clock ends a build either (t1131).** A nine-minute deadline
// (`maxDurationMs`, 540 000 ms) once ended exploration that was still making
// progress, so the plan check and saving the proposal could finish inside ten
// minutes. "No arbitrary limit ends or resets a run" (user, 2026-11-24): the
// build's budget carries no deadline, and a build that circles is loop
// detection's to catch.
//
// The cost ceiling is enforced by the purse, from each decision's worst case:
// no decision is sent that it could not pay for, and the loop ends
// `llm_evidence_loop.iteration_limit` with `bound: "budget"` and
// `budgetBound: "cost"`.
//
// This module does arithmetic only. It reads the harness's
// token constants, and is handed the run's purse.
//
// There is no byte limit on evidence here any more. `maxEvidenceContextBytes`
// (24,000, `AUTOMATION_STUDIO_EVIDENCE_CONTEXT_BYTES`) held what one decision
// was shown, and `maxEvidenceBytes` (1 MiB) what a build gathered; both are
// gone (2026-09-30). The model is shown every evidence entry in full, and the
// only bound on a request is the model's context window, enforced loudly
// before a request is sent (`runtime/llm/context-window.ts`).

import { resolveAutomationStudioLlmTokenLimits, type AutomationStudioLlmTokenLimits } from "../harness/index.ts";
import type { AutomationStudioLlmEvidenceLoopBudget } from "../loop-budget.ts";

export type AutomationStudioFlowBootstrapEvidenceLoopLimits = {
  /** Handed to the evidence loop as they are. */
  loop: {
    minToolCalls: number;
    /** The bounds that decide: the run's token budget and its purse; no deadline (header). */
    budget: AutomationStudioLlmEvidenceLoopBudget;
  };
};

/**
 * The loop limits and budget for one evidence-guided bootstrap: the resolution's token budget, and
 * `purseUsd`, the run's purse in dollars, as the loop's cost bound. Nothing here lowers or raises it.
 */
export function automationStudioFlowBootstrapEvidenceLoopLimits(resolution: {
  maxTotalTokensPerRun?: number | undefined;
  tokenLimits?: Partial<AutomationStudioLlmTokenLimits> | undefined;
}, purseUsd: number): AutomationStudioFlowBootstrapEvidenceLoopLimits {
  const maxCostUsd = purseUsd;
  // The most one decision may use, set aside before each call.
  const tokens = resolveAutomationStudioLlmTokenLimits(resolution.tokenLimits).limits;
  const budget: AutomationStudioLlmEvidenceLoopBudget = {
    ...(positive(resolution.maxTotalTokensPerRun) ? { maxTotalTokens: resolution.maxTotalTokensPerRun, maxTokensPerDecision: Math.min(tokens.maxTotalTokens, tokens.maxInputTokens + tokens.maxOutputTokens) } : {}),
    maxCostUsd
  };
  return { loop: { minToolCalls: 1, budget } };
}

function positive(value: number | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 1;
}
