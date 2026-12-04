import type { JsonObject } from "../../../../../core/index.ts";
import type { AutomationStudioRouteEffectSighting } from "../../../../../runtime/automation-host/index.ts";
import { environmentRouteFeatures } from "../features.ts";
import { environmentRouteEffectHolds } from "./holds.ts";
import { readEnvironmentRouteEffect } from "./read.ts";

/** The fewest controls a step must have brought for the absence of all of them to say its act did not take effect. */
const LEAST_BROUGHT = 3;

/**
 * Whether a lasting step's recorded effect appeared after it answered success.
 * `not_seen` is strong evidence only: the step brought at least three controls,
 * not one of them is there, and the view has neither gone where the step went
 * nor left where it started. A view that left its start without arriving
 * answered the act somehow, and that is `unknown`, as is everything else short
 * of the evidence.
 */
export function environmentRouteEffectSeen(effect: JsonObject, observed: JsonObject): AutomationStudioRouteEffectSighting {
  if (environmentRouteEffectHolds(effect, observed)) return "seen";
  const recorded = readEnvironmentRouteEffect(effect);
  if (recorded === undefined || recorded.added.length < LEAST_BROUGHT) return "unknown";
  const now = environmentRouteFeatures(observed);
  const controls = new Set(now.controls);
  const context = new Set(now.context);
  if (recorded.added.some((hash) => controls.has(hash))) return "unknown";
  if (recorded.moved === undefined) return "not_seen";
  if (recorded.moved.to.some((entry) => context.has(entry))) return "unknown";
  const atStart = recorded.moved.from.some((entry) => context.has(entry)) || recorded.removed.some((hash) => controls.has(hash));
  return atStart ? "not_seen" : "unknown";
}
