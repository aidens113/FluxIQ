import type { FluxNodePredictionMode } from "@fluxiq/contracts/fluxnode";
import {
  predictionPolicyAllowInExploreSetting,
  predictionPolicyDecayOnMissSetting,
  predictionPolicyEwmaAlphaSetting,
  predictionPolicyMaxEntriesSetting,
  predictionPolicyMinConfidenceSetting,
  predictionPolicyMinObservationsSetting,
  predictionPolicyPrepMinConfidenceSetting,
  predictionPolicyTtlMsSetting
} from "@fluxiq/contracts/settings";
import type { PredictionPolicyConfig } from "./types.ts";

function requireDefault<T>(key: string, value: T | undefined): T {
  if (value === undefined) throw new Error(`Missing default for setting ${key}.`);
  return value;
}

/** Default prediction policy derived directly from the `@fluxiq/contracts/settings` registry entries. */
export const DEFAULT_PREDICTION_POLICY: PredictionPolicyConfig = Object.freeze({
  minConfidence: requireDefault(predictionPolicyMinConfidenceSetting.key, predictionPolicyMinConfidenceSetting.default),
  minObservations: requireDefault(predictionPolicyMinObservationsSetting.key, predictionPolicyMinObservationsSetting.default),
  ewmaAlpha: requireDefault(predictionPolicyEwmaAlphaSetting.key, predictionPolicyEwmaAlphaSetting.default),
  decayOnMiss: requireDefault(predictionPolicyDecayOnMissSetting.key, predictionPolicyDecayOnMissSetting.default),
  prepMinConfidence: requireDefault(predictionPolicyPrepMinConfidenceSetting.key, predictionPolicyPrepMinConfidenceSetting.default),
  maxEntries: requireDefault(predictionPolicyMaxEntriesSetting.key, predictionPolicyMaxEntriesSetting.default),
  ttlMs: requireDefault(predictionPolicyTtlMsSetting.key, predictionPolicyTtlMsSetting.default),
  allowInExplore: requireDefault(predictionPolicyAllowInExploreSetting.key, predictionPolicyAllowInExploreSetting.default)
});

/** Merges partial caller overrides onto the registry defaults without mutating either input. */
export function mergePredictionPolicy(overrides?: Partial<PredictionPolicyConfig>): PredictionPolicyConfig {
  if (!overrides) return DEFAULT_PREDICTION_POLICY;
  return {
    minConfidence: overrides.minConfidence ?? DEFAULT_PREDICTION_POLICY.minConfidence,
    minObservations: overrides.minObservations ?? DEFAULT_PREDICTION_POLICY.minObservations,
    ewmaAlpha: overrides.ewmaAlpha ?? DEFAULT_PREDICTION_POLICY.ewmaAlpha,
    decayOnMiss: overrides.decayOnMiss ?? DEFAULT_PREDICTION_POLICY.decayOnMiss,
    prepMinConfidence: overrides.prepMinConfidence ?? DEFAULT_PREDICTION_POLICY.prepMinConfidence,
    maxEntries: overrides.maxEntries ?? DEFAULT_PREDICTION_POLICY.maxEntries,
    ttlMs: overrides.ttlMs ?? DEFAULT_PREDICTION_POLICY.ttlMs,
    allowInExplore: overrides.allowInExplore ?? DEFAULT_PREDICTION_POLICY.allowInExplore
  };
}

/**
 * Resolves the effective prediction mode for a run.
 * When `allowInExplore` is false, explore runs downgrade `speculate_exec` to `speculate_prep`.
 */
export function resolveEffectivePredictionMode(
  mode: FluxNodePredictionMode,
  policy: Pick<PredictionPolicyConfig, "allowInExplore">,
  isExploreMode: boolean
): FluxNodePredictionMode {
  if (mode === "speculate_exec" && isExploreMode && !policy.allowInExplore) return "speculate_prep";
  return mode;
}
