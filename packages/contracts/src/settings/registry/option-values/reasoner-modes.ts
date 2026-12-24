import { z } from "zod";

/**
 * Which reasoning engine drives a run:
 * - `llm`: default; uses the language-model evidence loop;
 * - `symbolic`: uses the deterministic symbolic connections engine.
 */
export const FLUXNODE_REASONER_MODES = Object.freeze(["llm", "symbolic"] as const);

export type FluxNodeReasonerMode = (typeof FLUXNODE_REASONER_MODES)[number];

/** Zod schema matching `FLUXNODE_REASONER_MODES`. */
export const fluxNodeReasonerModeSchema = z.enum(FLUXNODE_REASONER_MODES);
