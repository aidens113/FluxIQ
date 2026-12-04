import type { JsonObject } from "../../../../../core/index.ts";
import { environmentRouteFeatures } from "../features.ts";
import { readEnvironmentRouteEffect } from "./read.ts";

/**
 * Whether the view observed now already shows a step's recorded effect: every
 * control the step brought is there, and the view stands where the step went
 * when it moved. An effect that brought nothing says nothing, and never holds.
 * What the step took away is not asked: a later step may have brought it back.
 */
export function environmentRouteEffectHolds(effect: JsonObject, observed: JsonObject): boolean {
  const recorded = readEnvironmentRouteEffect(effect);
  if (recorded === undefined || recorded.added.length === 0) return false;
  const now = environmentRouteFeatures(observed);
  const controls = new Set(now.controls);
  const context = new Set(now.context);
  return recorded.added.every((hash) => controls.has(hash)) && (recorded.moved?.to ?? []).every((entry) => context.has(entry));
}
