import { z } from "zod";

/**
 * How the symbolic reasoner handles an unresolved knowledge gap:
 * - `auto`: default; escalates the narrow gap to a teacher model within the run purse and learns a validated rule;
 * - `off`: never escalates to a teacher model; pauses cleanly for a person when a gap cannot be resolved locally.
 */
export const FLUXNODE_TEACHER_ON_GAP_MODES = Object.freeze(["auto", "off"] as const);

export type FluxNodeTeacherOnGapMode = (typeof FLUXNODE_TEACHER_ON_GAP_MODES)[number];

/** Zod schema matching `FLUXNODE_TEACHER_ON_GAP_MODES`. */
export const fluxNodeTeacherOnGapModeSchema = z.enum(FLUXNODE_TEACHER_ON_GAP_MODES);
