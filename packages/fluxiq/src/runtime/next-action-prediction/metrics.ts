import type { FluxNodePredictionMode, FluxNodePredictionSummary } from "@fluxiq/contracts/fluxnode";
import type { PredictionRunMetrics } from "./types.ts";

/** Creates a zero-initialized mutable prediction metrics accumulator for one run. */
export function createPredictionRunMetrics(): PredictionRunMetrics {
  return {
    totalDecisions: 0,
    predicted: 0,
    hits: 0,
    misses: 0,
    overrides: 0,
    editsPromoted: 0,
    speculativeExecuted: 0,
    speculativeSucceeded: 0,
    speculativeFallbacks: 0,
    prepHintsEmitted: 0,
    estimatedLlmCallsSaved: 0,
    estimatedLatencySavedMs: 0,
    estimatedCostSavedUsd: 0
  };
}

/** Converts run metrics into the wire-level `FluxNodePredictionSummary` contract. */
export function toFluxNodePredictionSummary(
  mode: FluxNodePredictionMode,
  metrics: PredictionRunMetrics
): FluxNodePredictionSummary {
  return {
    mode,
    totalDecisions: metrics.totalDecisions,
    predicted: metrics.predicted,
    hits: metrics.hits,
    misses: metrics.misses,
    overrides: metrics.overrides,
    editsPromoted: metrics.editsPromoted,
    speculativeExecuted: metrics.speculativeExecuted,
    speculativeSucceeded: metrics.speculativeSucceeded,
    speculativeFallbacks: metrics.speculativeFallbacks,
    prepHintsEmitted: metrics.prepHintsEmitted,
    estimatedLlmCallsSaved: metrics.estimatedLlmCallsSaved,
    estimatedLatencySavedMs: Number.isFinite(metrics.estimatedLatencySavedMs) ? Math.max(0, metrics.estimatedLatencySavedMs) : 0,
    estimatedCostSavedUsd: Number.isFinite(metrics.estimatedCostSavedUsd) ? Math.max(0, metrics.estimatedCostSavedUsd) : 0
  };
}
