// Adapter implementing `GoalTranslator` for `createCachedGoalCompiler` over a
// structural `SymbolicLlmCompleter` outside `runtime/connections/` (keeping
// `runtime/connections/` 100% LLM-free per `connections-zero-llm`).
//
// Enforces the remaining run purse (`budgetUsd`), validates output strictly against
// `goalSpecSchema`, tracks exact `{ calls, tokens, usd }` usage (including failed
// calls that spent tokens), and fails closed on missing configuration, exhausted
// budget, invalid JSON, or invalid GoalSpec output so failed translations are never cached.

import { goalSpecSchema, type GoalSpec } from "@fluxiq/contracts/connections";
import type {
  GoalTranslationRequest,
  GoalTranslator
} from "../../../../../runtime/connections/index.ts";
import { automationStudioWithoutRunSecrets } from "../../../../../runtime/run-secrets/index.ts";
import {
  createSymbolicLlmCostLedger,
  extractJsonObjectFromReply,
  maskSymbolicLlmSecrets,
  type SymbolicLlmCallRecord,
  type SymbolicLlmCompleter,
  type SymbolicLlmCompletionResponse,
  type SymbolicLlmCostLedger,
  type SymbolicLlmUsageTotals
} from "./teacher-adapter.ts";

const DEFAULT_GOAL_COMPILER_MAX_TOKENS = 1024;

const GOAL_COMPILER_SYSTEM_PROMPT = [
  "You translate one ambiguous plain-English automation goal into a strict JSON GoalSpec.",
  "Respond with ONLY one valid JSON object matching the discriminated union (no markdown, no extra keys — every object is strict):",
  "",
  "GoalSpec kinds:",
  '1) achieve_facts: {"kind":"achieve_facts","id":"...","facts":[<ConditionClause>,...],<common>}',
  '2) extract_data: {"kind":"extract_data","id":"...","fields":["snake_case",...],"fromPattern"?:<FactAtom>,"filter"?:<GoalFilterExpr>,"extraction"?:<ExtractionPolicy>,<common>}',
  '3) sequence: {"kind":"sequence","id":"...","steps":[<GoalSpec>,...],"latchCompleted":true,<common>}',
  '   Always set "latchCompleted": true for multi-stage flows (navigation -> search -> sort -> extract) so completed steps stay satisfied after moving forward.',
  '4) any_of: {"kind":"any_of","id":"...","alternatives":[<GoalSpec>,...],<common>}',
  '5) for_each: {"kind":"for_each","id":"...","source":<ExtractDataGoalSpec>,"limit"?:<positive int>,"itemGoal":<GoalSpec>,"returnToSource"?:true,<common>}',
  "   Use for_each for drill-downs (open top N items, extract detail fields per item, return to source).",
  "",
  "<common> optional fields (all optional):",
  '- "constraints": [{"field":"...","operator":"<Op>","value":<FactTerm>,"targetFields"?:["..."],"unit"?: "...","valueKind"?:"number|date|duration|text"}]',
  '- "select": {"targetVar":"item","orderBy"?:"...","direction"?:"asc|desc","limit"?:<positive int>}',
  '- "verify": [<ConditionClause>,...]',
  '- "inputBindings": {"targetSection"?:"...","targetQuery"?:"...","siteHint"?:"...", ...}',
  "",
  "GoalFilterExpr (recursive boolean AST on extract_data.filter; preserve OR/NOT losslessly):",
  '- {"kind":"and","exprs":[<GoalFilterExpr>,...]}',
  '- {"kind":"or","exprs":[<GoalFilterExpr>,...]}',
  '- {"kind":"not","expr":<GoalFilterExpr>}',
  '- {"kind":"predicate","field":"...","operator":"<Op>","value":<FactTerm>,"targetFields"?:["title","abstract"],"unit"?:"points","valueKind"?:"number|date|duration|text"}',
  '  <Op> is one of: "eq" | "neq" | "lt" | "lte" | "gt" | "gte" | "contains" | "in" | "matches_concept".',
  "",
  "ExtractionPolicy (on extract_data.extraction):",
  '- "batchLimit": positive int — max batches/slices to traverse (NEVER conflate with rowLimit! e.g. "first 2 batches" or "advance once" => batchLimit: 2).',
  '- "rowLimit": positive int — max records to return (e.g. "top 200 results" => rowLimit: 200).',
  '- "dedupeBy": "all" or non-empty string[] of canonical keys.',
  '- "preserveOrder": boolean (true when preserving source order).',
  '- "optionalFields": string[] of fields that may be absent on some records.',
  '- "minFieldCoverage": number in [0, 1].',
  '- "sourceHint": string naming the target collection/grid when multiple exist.',
  '- "sort": {"field":"snake_case","direction":"asc|desc","applyInEnvironment":boolean} (set applyInEnvironment:true when the environment sort control should be applied before reading batches).',
  "",
  "FactAtom / FactTerm / ConditionClause:",
  '- ConditionClause: {"atom":<FactAtom>,"negated"?:boolean}',
  '- FactAtom: {"predicate":"...","args":[<FactTerm>,...]}',
  '- FactTerm: {"kind":"literal","value":string|number|boolean|null} | {"kind":"variable","name":"...","valueType"?:"..."} | {"kind":"node","nodeId":"..."}',
  "",
  "Domain-neutral conventions:",
  "- Navigation step: achieve_facts with view_state(lit('<section_slug>')) and inputBindings.targetSection.",
  "- Search step: achieve_facts with search_results_shown(lit(true)) and inputBindings.targetQuery.",
  "- Use real metric field names (points, comments, stars, downloads, votes, answers, mining_lvl) — never map non-monetary metrics to price.",
  "- Use canonical snake_case column names preserving every requested field.",
  "- Never include secrets, credentials, or client refs."
].join("\n");

/** Options accepted by `createSymbolicGoalTranslatorAdapter`. */
export type CreateSymbolicGoalTranslatorAdapterOptions = {
  readonly completer?: SymbolicLlmCompleter | undefined;
  readonly budgetUsd?: number | undefined;
  readonly ledger?: SymbolicLlmCostLedger | undefined;
  readonly maxTokens?: number | undefined;
  readonly onCall?: ((record: SymbolicLlmCallRecord) => void) | undefined;
};

/** Goal translator adapter handle exposing the `GoalTranslator` and usage totals. */
export type SymbolicGoalTranslatorAdapter = {
  readonly translator: GoalTranslator;
  readonly getUsage: () => SymbolicLlmUsageTotals;
};

function sanitizeCount(value: number): number {
  return Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0;
}

function sanitizeUsd(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function buildGoalTranslationPrompt(request: GoalTranslationRequest): string {
  const payload = {
    goal: request.goal,
    normalizedGoal: request.normalizedGoal,
    goalHash: request.goalHash,
    ...(request.inputs !== undefined ? { inputSchema: request.inputs } : {})
  };
  return JSON.stringify(automationStudioWithoutRunSecrets(payload), null, 2);
}

/**
 * Builds a fail-closed `GoalTranslator` over a structural `SymbolicLlmCompleter`
 * suitable for `createCachedGoalCompiler({ translator })`.
 */
export function createSymbolicGoalTranslatorAdapter(
  options: CreateSymbolicGoalTranslatorAdapterOptions
): SymbolicGoalTranslatorAdapter {
  const ledger = options.ledger ?? createSymbolicLlmCostLedger(options.budgetUsd);
  const maxTokens = options.maxTokens ?? DEFAULT_GOAL_COMPILER_MAX_TOKENS;

  const translator: GoalTranslator = async (
    request: GoalTranslationRequest
  ): Promise<GoalSpec> => {
    if (options.completer === undefined) {
      throw new Error(
        "symbolic_goal_translator_unavailable: No LLM completer is configured for goal translation."
      );
    }
    if (!ledger.hasBudget()) {
      throw new Error(
        "symbolic_goal_translator_budget_exhausted: Run budget is exhausted; goal translation skipped."
      );
    }

    const remaining = ledger.remainingUsd();
    let response: SymbolicLlmCompletionResponse;
    try {
      response = await options.completer.complete({
        role: "goal_compiler",
        system: GOAL_COMPILER_SYSTEM_PROMPT,
        prompt: buildGoalTranslationPrompt(request),
        maxTokens,
        ...(remaining !== undefined ? { budgetRemainingUsd: remaining } : {})
      });
    } catch (error) {
      const message = maskSymbolicLlmSecrets(
        error instanceof Error ? error.message : String(error)
      );
      throw new Error(`symbolic_goal_translator_failed: ${message}`);
    }

    ledger.record(response);
    const parsedJson = extractJsonObjectFromReply(response.text);
    if (!parsedJson.ok) {
      options.onCall?.({
        role: "goal_compiler",
        provider: response.provider,
        model: response.model,
        inputTokens: sanitizeCount(response.inputTokens),
        outputTokens: sanitizeCount(response.outputTokens),
        costUsd: sanitizeUsd(response.costUsd),
        status: "invalid_output",
        detail: parsedJson.reason
      });
      throw new Error(`symbolic_goal_translator_invalid_json: ${parsedJson.reason}`);
    }

    const validated = goalSpecSchema.safeParse(parsedJson.value);
    if (!validated.success) {
      const detail = validated.error.issues
        .map((issue) => `${issue.path.join(".") || "goalSpec"}: ${issue.message}`)
        .join("; ");
      const reason = `Translated GoalSpec failed schema validation: ${detail}`;
      options.onCall?.({
        role: "goal_compiler",
        provider: response.provider,
        model: response.model,
        inputTokens: sanitizeCount(response.inputTokens),
        outputTokens: sanitizeCount(response.outputTokens),
        costUsd: sanitizeUsd(response.costUsd),
        status: "invalid_output",
        detail: reason
      });
      throw new Error(`symbolic_goal_translator_invalid_spec: ${reason}`);
    }

    options.onCall?.({
      role: "goal_compiler",
      provider: response.provider,
      model: response.model,
      inputTokens: sanitizeCount(response.inputTokens),
      outputTokens: sanitizeCount(response.outputTokens),
      costUsd: sanitizeUsd(response.costUsd),
      status: "succeeded"
    });
    return validated.data;
  };

  return {
    translator,
    getUsage: () => ledger.totals()
  };
}
