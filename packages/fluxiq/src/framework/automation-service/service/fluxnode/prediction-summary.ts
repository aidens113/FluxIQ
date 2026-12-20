// Normalizes and validates next-action prediction metrics into a FluxNode run result summary.

import {
  fluxNodePredictionSummarySchema,
  type FluxNodePredictionMode,
  type FluxNodePredictionSummary
} from "@fluxiq/contracts/fluxnode";

/** Raw or partial next-action prediction metrics collected during a FluxNode run. */
export type FluxNodePredictionSummaryInput = {
  mode: FluxNodePredictionMode;
  totalDecisions?: number | undefined;
  predicted?: number | undefined;
  hits?: number | undefined;
  misses?: number | undefined;
  overrides?: number | undefined;
  editsPromoted?: number | undefined;
  speculativeExecuted?: number | undefined;
  speculativeSucceeded?: number | undefined;
  speculativeFallbacks?: number | undefined;
  prepHintsEmitted?: number | undefined;
  estimatedLlmCallsSaved?: number | undefined;
  estimatedLatencySavedMs?: number | undefined;
  estimatedCostSavedUsd?: number | undefined;
};

/**
 * Normalizes and validates prediction metrics into `FluxNodePredictionSummary`.
 * Returns `undefined` when `input` is absent, or when `mode === "off"` and there was zero activity.
 */
export function buildFluxNodePredictionSummary(
  input: FluxNodePredictionSummaryInput | undefined
): FluxNodePredictionSummary | undefined {
  if (input === undefined) return undefined;
  const candidate: FluxNodePredictionSummary = {
    mode: input.mode,
    totalDecisions: normalizeCount(input.totalDecisions),
    predicted: normalizeCount(input.predicted),
    hits: normalizeCount(input.hits),
    misses: normalizeCount(input.misses),
    overrides: normalizeCount(input.overrides),
    editsPromoted: normalizeCount(input.editsPromoted),
    speculativeExecuted: normalizeCount(input.speculativeExecuted),
    speculativeSucceeded: normalizeCount(input.speculativeSucceeded),
    speculativeFallbacks: normalizeCount(input.speculativeFallbacks),
    prepHintsEmitted: normalizeCount(input.prepHintsEmitted),
    estimatedLlmCallsSaved: normalizeCount(input.estimatedLlmCallsSaved),
    estimatedLatencySavedMs: normalizeNonNegative(input.estimatedLatencySavedMs),
    estimatedCostSavedUsd: normalizeNonNegative(input.estimatedCostSavedUsd)
  };
  const parsed = fluxNodePredictionSummarySchema.parse(candidate);
  if (parsed.mode === "off" && !hasPredictionActivity(parsed)) {
    return undefined;
  }
  return parsed;
}

function normalizeCount(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

function normalizeNonNegative(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 0;
  return value;
}

function hasPredictionActivity(summary: FluxNodePredictionSummary): boolean {
  return (
    summary.totalDecisions > 0 ||
    summary.predicted > 0 ||
    summary.hits > 0 ||
    summary.misses > 0 ||
    summary.overrides > 0 ||
    summary.editsPromoted > 0 ||
    summary.speculativeExecuted > 0 ||
    summary.speculativeSucceeded > 0 ||
    summary.speculativeFallbacks > 0 ||
    summary.prepHintsEmitted > 0 ||
    summary.estimatedLlmCallsSaved > 0 ||
    summary.estimatedLatencySavedMs > 0 ||
    summary.estimatedCostSavedUsd > 0
  );
}
