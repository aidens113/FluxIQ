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
  "Respond with ONLY one JSON object matching one of these discriminated union shapes (no extra keys):",
  '1) {"kind":"achieve_facts","id":"...","facts":[{"atom":{"predicate":"...","args":[{"kind":"literal","value":...}]}}],"constraints":[...],"select":{...}}',
  '2) {"kind":"extract_data","id":"...","fields":["..."],"constraints":[...],"select":{...}}',
  '3) {"kind":"sequence","id":"...","steps":[<GoalSpec>,...]}',
  '4) {"kind":"any_of","id":"...","alternatives":[<GoalSpec>,...]}',
  "Never include secrets, credentials, or client refs."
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
