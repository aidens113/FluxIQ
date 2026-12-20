import { z } from "zod";

/**
 * How next-action prediction participates in a run:
 * - `off`: default; no lookup, no writes, no hints, no speculation;
 * - `shadow`: predict and compare against actual choices, updating the store only;
 * - `speculate_prep`: shadow plus non-blocking advisory prepare hints before state settles;
 * - `speculate_exec`: speculate_prep plus running eligible high-confidence non-lasting actions without a model call.
 */
export const FLUXNODE_PREDICTION_MODES = Object.freeze(["off", "shadow", "speculate_prep", "speculate_exec"] as const);

export type FluxNodePredictionMode = (typeof FLUXNODE_PREDICTION_MODES)[number];

/** Zod schema matching `FLUXNODE_PREDICTION_MODES`. */
export const fluxNodePredictionModeSchema = z.enum(FLUXNODE_PREDICTION_MODES);
