import type { CommerceRestriction } from "./types.ts";

/**
 * Whether an operator restriction holds at `nowMs`: from its start
 * (inclusive) until its lift (exclusive), or for good while not lifted. The
 * entitlement and cloud admission both decide by it, so they cannot disagree.
 */
export function restrictionInForce(restriction: CommerceRestriction, nowMs: number): boolean {
  if (restriction.restrictedAtMs > nowMs) return false;
  return restriction.lift === null || restriction.lift.liftedAtMs > nowMs;
}
