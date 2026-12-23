import { z } from "zod";

/**
 * How repeat-action loop guards behave during a run:
 * - `strict`: default; enforces exact-repeat, near-repeat, same-act, cycle, and no-progress limits;
 * - `relaxed`: applies configured thresholds and honours per-action `repeatable` exemptions while keeping runaway guards active;
 * - `off`: disables repeat-action refusals and cycle guards.
 */
export const FLUXNODE_REPEAT_POLICY_MODES = Object.freeze(["strict", "relaxed", "off"] as const);

export type FluxNodeRepeatPolicyMode = (typeof FLUXNODE_REPEAT_POLICY_MODES)[number];

/** Zod schema matching `FLUXNODE_REPEAT_POLICY_MODES`. */
export const fluxNodeRepeatPolicyModeSchema = z.enum(FLUXNODE_REPEAT_POLICY_MODES);
