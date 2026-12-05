// What an evidence loop has left to spend, and what the model is told of it.
//
// A build used to stop at a call count: 26 decisions, whatever it had left, and
// with the evidence total no longer binding, realistic builds on the Week 2
// sites walked filters and pages right up to that count and ended
// `evidence_iteration_limit` without writing a Flow (`run-mubs2sme-75efe4a4`,
// `run-mubri4yg-10d01258`). Nothing had told the model that its decisions were
// running out, so it never planned to finish. The count was also the wrong
// bound: the standing decision is that a loop iterates while it makes progress
// and stops on a guard that means something -- the run's cost, its token
// budget, its deadline, or the no-progress guard -- with a call count only a
// far-away backstop.
//
// So a loop given a budget works out, before every decision, how many more
// decisions each bound leaves it, from what it has actually spent, and the
// smallest of them is what it has left. The model is told, in closed numbers,
// as the newest evidence entry. When one decision is left the loop is offered
// only completion, and runs no further exploration (its tools stay listed, and
// are answered unrun: below, t869).
//
// Tokens are read from each decision's reported usage. A decision the caller
// could not use reports none, so it is counted at the loop's average; and one
// decision's worth is held back for calls the loop cannot see that spend the
// same run budget, such as the build's one reading of its instructions.
//
// **Cost is counted, never enforced, here (t234).** The purse
// (`./build-purse/purse.ts`, held through `./evidence-loop/cost-purse.ts`) is
// the only cost authority: before each decision is sent its own worst case is
// priced from its request, and one the purse cannot pay for is never sent --
// the only way a loop ends on cost. The cost count reads that same purse --
// what is spent, the earlier builds of the same Flow creation included, and
// what is in flight -- holds nothing back, and is never less than one: it tells
// the model what is left and when to wrap up, and leaves the deciding to the
// purse. It used to hold back an extra average decision and count to zero on
// its own, and `run-muqbzu32-8691a65e` stopped with $0.0738 of $0.10 spent and
// a next decision of $0.0245 at worst that the purse would have paid for.
//
// **What judging needs is not the exploration's to spend (t254).** A build
// with a judge keeps its judging pair back from every decision
// (`./build-purse/purse.ts`, `keepBackForJudging`), and the count takes it out
// of what is left: the model is told what exploration may still spend, and
// reaches its wrap-up while the decision that finishes and the judging after
// it are both still paid for. `run-murzln6g` was told of $0.0111 it could not
// have spent on a repair and judged.
//
// **The last decisions are for finishing, not only the very last one.** The
// last decision used to be the only one offered completion alone, so a
// completion refused on it had no turn left to be corrected:
// `run-mulxsbyy-d4d4c7a1` was refused on its forced final decision and ended
// with nothing. From `AUTOMATION_STUDIO_LLM_EVIDENCE_LOOP_WRAP_UP_DECISIONS`
// decisions left, the loop stops offering new tools and offers completion and
// amendments, so a refusal still has two decisions to be answered in -- one to
// amend what it names, one to finish again -- before the last.
//
// **A wrap-up keeps its tool list (t869).** A wrap-up used to offer no tools,
// holding its schema to completion and amendments: `run-mw37vz9n-a77a02c2`
// re-sent 123K characters at step 118 when the head shrank by 14K, and
// `run-mvwx2cob-3454e2ce` 118K at its step 64. That schema is words the model
// reads, never enforced on it (`jsonText`, `../models/providers/anthropic/schema.ts`),
// so saying it in the budget entry says the same for nothing. The loop now
// offers every tool it offered before and withholds every call at dispatch
// (`withholds`, `./evidence-loop.ts`: answered `not_offered`, never run). The
// withdrawal is said in the budget entry, which rides after the window, so the
// head of the request does not change.
//
// **A loop may count calls too (t570).** A budget that names `countCalls`
// counts the calls its purse can still hold (`purse.callsLeft`), less the
// calls it keeps back (`keptForFinishing`), as one more bound: one decision is
// one call. As with cost the count is never none: the purse decides. A budget
// without it counts as before.
//
// **Coming decisions are priced as they will cost, cache included (t1146).**
// The decisions after the next used to be counted at the average of those so
// far. A provider's cache makes the first decisions the dearest -- they write
// the prefix every later one reads -- so the average said a run with $0.1992
// left had three decisions when about ten would fit (owing-list, 2026-12-04:
// two decisions wrote ~16-17K tokens to the cache at ~$0.05 each, later ones
// read it at $0.013-0.027), and its wrap-up began at its second decision. The
// purse now prices what a decision costs given what is cached
// (`purse.decisionUsd`, `./evidence-loop/cost-purse.ts`): cache-read rate for
// the cached part, input rate for the new part, the reply as observed. The
// next decision is still reserved at its worst case, as the purse holds it.
//
// The candidate mode these words once also served (`discoveryOnly`: a loop
// that submitted and tested a whole candidate instead of drafting) went with
// the old build modes (t1114 B16): only answer-first runs the loop, and it drafts.

import type { JsonObject } from "../../core/index.ts";
import type { AutomationStudioLlmEvidenceLoopBudgetBound, AutomationStudioLlmEvidenceLoopDecision } from "./evidence-loop/index.ts";
import { AUTOMATION_STUDIO_LLM_LOOP_DECISION_TOOL_ID } from "./loop-decision/index.ts";

/**
 * Decisions left from which the loop offers only completion and amendments:
 * the wrap-up. Three, so a completion refused on the first of them has one
 * decision to amend and one to finish again.
 */
export const AUTOMATION_STUDIO_LLM_EVIDENCE_LOOP_WRAP_UP_DECISIONS = 3;

/** The bounds a loop is given, each optional. */
export type AutomationStudioLlmEvidenceLoopBudget = {
  /** The run's whole token budget. */
  maxTotalTokens?: number;
  /** The most one decision may use. The run's budget refuses a call once less than this is left. */
  maxTokensPerDecision?: number;
  /** The run's cost ceiling, held against what decisions report having spent. */
  maxCostUsd?: number;
  /** How long the loop may run from its start. */
  maxDurationMs?: number;
  /** The clock; `Date.now` when absent. */
  now?: () => number;
  /**
   * Count the calls the purse can still hold as a bound (header, t570),
   * keeping `keptForFinishing` of them back for the judges of the trials the
   * wrap-up makes. Absent, calls are not counted here: the purse refuses a
   * call past its cap, as before.
   */
  countCalls?: { keptForFinishing: number };
};

/** What the loop has spent so far. */
export type AutomationStudioLlmEvidenceLoopSpending = {
  /** Decisions asked for, usable or not. */
  decisions: number;
  /** Decisions whose usage was reported and counted below. */
  reportedDecisions: number;
  totalTokens: number;
  estimatedCostUsd: number;
  elapsedMs: number;
  /**
   * The worst case of the last decision sent, priced from its request
   * (`./build-purse/`): every input token uncached, its reply at its reserve.
   * Each request carries everything before it, so the next costs at least this
   * at worst. The next decision is reserved at this or the average, whichever
   * is larger, and the rest are counted at what a decision costs given what
   * is cached (`purse.decisionUsd`, t1146), or the average before that is
   * known: the average alone said
   * three decisions were left on `run-mup2u8o3-6697c4be` when the next one
   * alone could cost $0.15, and this alone for every decision withdrew tools
   * with $0.09 left on `run-muq3uozx-3153564b` when calls cost $0.003.
   */
  nextDecisionCostUsd?: number;
  /**
   * The purse the loop's decisions are held against, read before this
   * decision: the cost count reads it rather than the loop's own figures, so
   * what earlier builds of the same Flow creation spent, what calls in
   * flight are held at and what is kept back for judging the Flow
   * (`keptBackUsd`, t254) count, and nothing else is held back. Absent, the
   * count reads `maxCostUsd` and `estimatedCostUsd`.
   */
  purse?: {
    ceilingUsd: number; spentUsd: number; pendingUsd: number; keptBackUsd?: number; callsLeft?: number;
    /**
     * What a coming decision costs given what the provider's cache now holds, at its own rates
     * (`./evidence-loop/cost-purse.ts`, t1146): the decisions after the next are counted at it. Absent before a
     * decision has reported its usage, or where nothing prices it; they are then counted at the average.
     */
    decisionUsd?: number;
  };
};

/** What is left, this decision included. Only the bounds the budget names appear. */
export type AutomationStudioLlmEvidenceLoopRemaining = {
  /** Infinite where the budget names no bound that counts down (t1056: no count of turns stands behind them). */
  decisionsLeft: number;
  /**
   * The bound that left the fewest decisions, and so the one that ends the
   * loop if nothing changes -- unless it is cost, which never ends a loop on
   * its count: the purse does, by refusing a decision. Recorded on an
   * exhausted loop so a reader need not work out from the trace which of
   * tokens and time it was (`./evidence-loop/exhaustion.ts`). Never shown to
   * the model.
   */
  limitedBy?: AutomationStudioLlmEvidenceLoopBudgetBound | undefined;
  tokensLeft?: number;
  costLeftUsd?: number;
  secondsLeft?: number;
  /** The calls the purse can still hold, when the budget counts calls (header, t570). */
  callsLeft?: number;
};

/** Floating-point slack, as the purse allows, so money for exactly one worst case counts it. */
const COST_EPSILON_USD = 1e-9;

/** The evidence entry the remaining budget is shown under. */
export const AUTOMATION_STUDIO_LLM_EVIDENCE_BUDGET_TOOL_ID = "core.budget";

const BUDGET_INSTRUCTION = "What this exploration has left, this decision included. Plan to complete while it is enough: running out ends the exploration without a result.";
const FINAL_INSTRUCTION = "This is your last decision, so only complete can be taken, whatever else is listed: write the result now from the evidence you have.";
const WRAP_UP_INSTRUCTION = "Only a few decisions are left, so no tool runs now: every tool is still listed, but a call to one is answered without running and spends a decision. Complete now from the draft you have. If completing is refused, amend the draft as the refusal says and complete again.";
/**
 * Whether this decision is in the wrap-up, the tools it offers, and whether a
 * call to a tool is one the wrap-up withholds. Outside the wrap-up every
 * eligible tool is offered. In it too, so the head of the request is unchanged
 * (header, t869), and every call is withheld. The purse and hard bounds still
 * decide whether another decision can run. `answersUnrun` is whether a decision
 * is one of those calls: the model's own decision about a caught repeat is not
 * withheld, and neither is a rerun an amendment asks for.
 */
export function automationStudioLlmEvidenceLoopWrapUp<Tool extends { toolId: string }>(input: {
  remaining: AutomationStudioLlmEvidenceLoopRemaining | undefined | false;
  canComplete: boolean;
  tools: readonly Tool[];
}): { wrappingUp: boolean; offered: Tool[]; withholds: (toolId: string, input?: unknown) => boolean; answersUnrun: (decision: AutomationStudioLlmEvidenceLoopDecision) => boolean } {
  const left = input.remaining ? input.remaining.decisionsLeft : undefined;
  const wrappingUp = left !== undefined && left <= AUTOMATION_STUDIO_LLM_EVIDENCE_LOOP_WRAP_UP_DECISIONS && input.canComplete;
  const calls = (decision: AutomationStudioLlmEvidenceLoopDecision) => decision.kind === "action_batch" || (decision.kind === "tool_call" && decision.toolId !== AUTOMATION_STUDIO_LLM_LOOP_DECISION_TOOL_ID);
  return { wrappingUp, offered: [...input.tools], withholds: () => wrappingUp, answersUnrun: (decision) => wrappingUp && calls(decision) };
}

/**
 * How many decisions each bound still allows, and the smallest of them as `decisionsLeft`. There is no iteration
 * backstop among them (t1056): a budget that names no bound that counts down leaves the decisions uncounted.
 */
export function automationStudioLlmEvidenceLoopRemaining(budget: AutomationStudioLlmEvidenceLoopBudget, spent: AutomationStudioLlmEvidenceLoopSpending): AutomationStudioLlmEvidenceLoopRemaining {
  const unreported = Math.max(0, spent.decisions - spent.reportedDecisions);
  const averageTokens = spent.reportedDecisions ? spent.totalTokens / spent.reportedDecisions : budget.maxTokensPerDecision ?? 0;
  const averageCost = spent.reportedDecisions ? spent.estimatedCostUsd / spent.reportedDecisions : 0;
  const counts: Array<[AutomationStudioLlmEvidenceLoopBudgetBound, number]> = [];
  const uncounted = Number.POSITIVE_INFINITY;
  const remaining: Omit<AutomationStudioLlmEvidenceLoopRemaining, "decisionsLeft" | "limitedBy"> = {};
  if (budget.maxTotalTokens !== undefined) {
    // Unreported decisions at the average, and one more held back.
    const tokensLeft = budget.maxTotalTokens - spent.totalTokens - (unreported + 1) * averageTokens;
    const perDecision = budget.maxTokensPerDecision ?? averageTokens;
    counts.push(["tokens", tokensLeft < perDecision ? 0 : 1 + Math.floor((tokensLeft - perDecision) / Math.max(1, averageTokens))]);
    remaining.tokensLeft = Math.max(0, Math.floor(tokensLeft));
  }
  if (budget.maxCostUsd !== undefined || spent.purse) {
    // What the purse has left for decisions: its ceiling less what is spent,
    // what is in flight and what is kept back for judging, with nothing else
    // held back. Without one, the loop's own figures.
    const costLeft = spent.purse
      ? spent.purse.ceilingUsd - spent.purse.spentUsd - spent.purse.pendingUsd - (spent.purse.keptBackUsd ?? 0)
      : budget.maxCostUsd! - spent.estimatedCostUsd - unreported * averageCost;
    // As the token bound counts: the next decision is reserved at its worst
    // case, once, and those after it at what decisions have actually cost.
    // Counting every one at the worst case withdrew tools with $0.09 left when
    // calls cost a tenth of it (`run-muq3uozx-3153564b`). Before anything is
    // reported, the worst case is the only price known.
    // The decisions after it are counted at what one costs given what is cached
    // (header, t1146), where the purse prices that; else at the average.
    const worstCase = Math.max(averageCost, spent.nextDecisionCostUsd !== undefined && Number.isFinite(spent.nextDecisionCostUsd) ? spent.nextDecisionCostUsd : 0);
    const cachedPrice = spent.purse?.decisionUsd;
    const perDecision = cachedPrice !== undefined && Number.isFinite(cachedPrice) && cachedPrice > 0 ? cachedPrice : spent.reportedDecisions ? averageCost : worstCase;
    const counted = costLeft <= 0 || costLeft + COST_EPSILON_USD < worstCase ? 0 : perDecision > 0 ? 1 + Math.floor((costLeft - worstCase + COST_EPSILON_USD) / perDecision) : uncounted;
    // Never none: the decision is sent and the purse decides. At one, the loop
    // offers finishing, never exploration; it does not end there
    // (`./evidence-loop.ts`).
    counts.push(["cost", Math.max(1, counted)]);
    remaining.costLeftUsd = Math.max(0, Math.floor(costLeft * 10_000) / 10_000);
  }
  if (budget.countCalls && spent.purse?.callsLeft !== undefined) {
    // One decision is one call; the finishing trials' judges are kept back. Never none: the purse decides.
    const callsLeft = Math.max(0, spent.purse.callsLeft);
    counts.push(["calls", Math.max(1, callsLeft - Math.max(0, budget.countCalls.keptForFinishing))]);
    remaining.callsLeft = callsLeft;
  }
  if (budget.maxDurationMs !== undefined) {
    const msLeft = budget.maxDurationMs - spent.elapsedMs;
    const averageMs = spent.decisions ? spent.elapsedMs / spent.decisions : 0;
    counts.push(["duration", msLeft <= 0 ? 0 : averageMs > 0 ? Math.floor(msLeft / averageMs) : uncounted]);
    remaining.secondsLeft = Math.max(0, Math.floor(msLeft / 1_000));
  }
  // The first of the smallest; none where no bound counts down.
  if (!counts.length) return { decisionsLeft: uncounted, ...remaining };
  const [limitedBy, fewest] = counts.reduce((least, entry) => entry[1] < least[1] ? entry : least);
  return { decisionsLeft: Math.max(0, fewest), ...(Number.isFinite(fewest) ? { limitedBy } : {}), ...remaining };
}

/** The entry the model reads its remaining budget from: closed numbers and Core's words. */
export function automationStudioLlmEvidenceBudgetEntry(
  iteration: number,
  remaining: AutomationStudioLlmEvidenceLoopRemaining,
  /** Whether the loop is withholding new tools this decision; absent, read from what is left. */
  wrappingUp?: boolean
): { callId: string; toolId: string; value: JsonObject } {
  // A count no bound gives is left out: an infinite figure is no number to show (t1056).
  const { limitedBy: _limitedBy, decisionsLeft, ...rest } = remaining;
  const shown = Number.isFinite(decisionsLeft) ? { decisionsLeft, ...rest } : rest;
  const wrapping = wrappingUp ?? remaining.decisionsLeft <= AUTOMATION_STUDIO_LLM_EVIDENCE_LOOP_WRAP_UP_DECISIONS;
  const instruction = remaining.decisionsLeft <= 1 ? FINAL_INSTRUCTION : wrapping ? WRAP_UP_INSTRUCTION : BUDGET_INSTRUCTION;
  return {
    callId: `${AUTOMATION_STUDIO_LLM_EVIDENCE_BUDGET_TOOL_ID}.${iteration}`,
    toolId: AUTOMATION_STUDIO_LLM_EVIDENCE_BUDGET_TOOL_ID,
    value: {
      code: "llm_evidence_loop.budget",
      ...shown,
      instruction
    }
  };
}

/** Whether every bound given is a finite number a loop can count down from. */
export function automationStudioLlmEvidenceLoopBudgetValid(budget: AutomationStudioLlmEvidenceLoopBudget): boolean {
  const bounds = [budget.maxTotalTokens, budget.maxTokensPerDecision, budget.maxCostUsd, budget.maxDurationMs];
  return bounds.every((bound) => bound === undefined || (typeof bound === "number" && Number.isFinite(bound) && bound > 0))
    && (budget.now === undefined || typeof budget.now === "function")
    && (budget.countCalls === undefined || (Number.isSafeInteger(budget.countCalls.keptForFinishing) && budget.countCalls.keptForFinishing >= 0));
}
