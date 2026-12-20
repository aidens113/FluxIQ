// Summary of next-action prediction activity and estimated savings for a FluxNode run.

import { z } from "zod";
import { fluxNodePredictionModeSchema } from "../../../settings/registry/option-values/index.ts";
import { fluxNodeFieldSchemas } from "../../fields/index.ts";

/**
 * Counts, mode, and estimated savings reported by next-action prediction on a run result.
 */
export const fluxNodePredictionSummarySchema = z
  .object({
    mode: fluxNodePredictionModeSchema,
    totalDecisions: fluxNodeFieldSchemas.count,
    predicted: fluxNodeFieldSchemas.count,
    hits: fluxNodeFieldSchemas.count,
    misses: fluxNodeFieldSchemas.count,
    overrides: fluxNodeFieldSchemas.count,
    editsPromoted: fluxNodeFieldSchemas.count,
    speculativeExecuted: fluxNodeFieldSchemas.count,
    speculativeSucceeded: fluxNodeFieldSchemas.count,
    speculativeFallbacks: fluxNodeFieldSchemas.count,
    prepHintsEmitted: fluxNodeFieldSchemas.count,
    estimatedLlmCallsSaved: fluxNodeFieldSchemas.count,
    estimatedLatencySavedMs: z.number().finite().nonnegative(),
    estimatedCostSavedUsd: fluxNodeFieldSchemas.usd
  })
  .strict();

export type FluxNodePredictionSummary = z.infer<typeof fluxNodePredictionSummarySchema>;
