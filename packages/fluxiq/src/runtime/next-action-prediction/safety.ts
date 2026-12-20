import type { PredictionSafetyInput } from "./types.ts";

/** Denial reason emitted by the fail-closed speculative execution safety gate. */
export type PredictionSafetyDenialReason =
  | "cooldown"
  | "lasting_action"
  | "declared_consequences"
  | "secret_bound"
  | "not_speculative"
  | "insufficient_observations"
  | "low_confidence";

/** Structured verdict of evaluating whether an action may run in `speculate_exec` mode. */
export type PredictionSafetyDecision =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly reason: PredictionSafetyDenialReason };

/**
 * Fail-closed safety gate for `speculate_exec`. Permits speculative execution only when:
 * - not in round cooldown,
 * - `action.lasting === undefined`,
 * - `action.consequences === undefined` and `declaredConsequences` is empty,
 * - no parameter or referenced node attribute is marked secret,
 * - either `action.returns === "data"` with `mutates === false`, or `action.speculative === true`,
 * - `stats.hits >= policy.minObservations`, and
 * - `stats.ewmaConfidence >= policy.minConfidence`.
 */
export function evaluateSpeculativeExecutionSafety(input: PredictionSafetyInput): PredictionSafetyDecision {
  if (input.inCooldown) return { allowed: false, reason: "cooldown" };
  if (input.action.lasting !== undefined) return { allowed: false, reason: "lasting_action" };
  if (input.action.consequences !== undefined) return { allowed: false, reason: "declared_consequences" };
  if ((input.declaredConsequences?.length ?? 0) > 0) return { allowed: false, reason: "declared_consequences" };
  if (input.hasSecretParamOrAttr === true) return { allowed: false, reason: "secret_bound" };
  const isSafeDataRead = input.action.returns === "data" && input.mutates === false;
  if (!isSafeDataRead && input.action.speculative !== true) {
    return { allowed: false, reason: "not_speculative" };
  }
  if (input.stats.hits < input.policy.minObservations) {
    return { allowed: false, reason: "insufficient_observations" };
  }
  if (!Number.isFinite(input.stats.ewmaConfidence) || input.stats.ewmaConfidence < input.policy.minConfidence) {
    return { allowed: false, reason: "low_confidence" };
  }
  return { allowed: true };
}

/** Boolean predicate wrapping `evaluateSpeculativeExecutionSafety`. */
export function isSpeculativeExecutionAllowed(input: PredictionSafetyInput): boolean {
  return evaluateSpeculativeExecutionSafety(input).allowed;
}
