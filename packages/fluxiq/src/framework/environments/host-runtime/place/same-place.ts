import { compareEnvironmentRouteSignatures } from "../route-state/index.ts";
import type { EnvironmentPlace } from "./place.ts";

/**
 * Whether a run stands where it stood: the same client, and a view that says the
 * same of itself, word for word, whatever its items are now, or that its
 * signature says is the same.
 */
export function sameEnvironmentPlace(before: EnvironmentPlace, now: EnvironmentPlace): boolean {
  if (before.sessionId !== now.sessionId) return false;
  return (before.context !== "" && before.context === now.context) || compareEnvironmentRouteSignatures(before.signature, now.signature).matches;
}
