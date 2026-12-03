import type { JsonObject } from "../../../../../core/index.ts";
import type { AutomationStudioRouteReachAnswer } from "../../../../../runtime/automation-host/contracts/index.ts";
import { environmentRouteFeatures } from "../features.ts";
import { readEnvironmentRouteEffect } from "./read.ts";

/**
 * Whether the view stands where a passed-over step's recorded effect went. An
 * environment declares no way to go to a place, so nothing is moved here: an
 * effect that moved the view elsewhere is `unreached` unless the view is there.
 */
export function environmentRouteEffectReached(effect: JsonObject, observed: JsonObject): AutomationStudioRouteReachAnswer {
  const recorded = readEnvironmentRouteEffect(effect);
  if (recorded === undefined) return "unreached";
  if (recorded.moved === undefined) return "stays";
  const context = new Set(environmentRouteFeatures(observed).context);
  return recorded.moved.to.every((entry) => context.has(entry)) ? "already_there" : "unreached";
}
