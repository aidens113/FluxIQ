import type { JsonObject } from "../../../../../core/index.ts";
import { environmentRouteFeatures } from "../features.ts";
import { ENVIRONMENT_ROUTE_SAMPLE } from "../sample.ts";
import { ENVIRONMENT_ROUTE_VERSION } from "../version.ts";

/**
 * What one step did to the view, from the route state before it and the one
 * after: samples of the controls it brought (`added`) and took away
 * (`removed`), and, when an entry of the context took another shape, the
 * entries it went `to` and came `from` (`moved`).
 */
export function signEnvironmentRouteEffect(before: JsonObject, after: JsonObject): JsonObject {
  const from = environmentRouteFeatures(before);
  const to = environmentRouteFeatures(after);
  const effect: JsonObject = { v: ENVIRONMENT_ROUTE_VERSION.effect, added: missing(to.controls, from.controls), removed: missing(from.controls, to.controls) };
  const moved = { to: missing(to.context, from.context), from: missing(from.context, to.context) };
  if (moved.to.length > 0) effect.moved = moved;
  return effect;
}

/** The smallest of `values` that `other` lacks. */
function missing(values: readonly string[], other: readonly string[]): string[] {
  const known = new Set(other);
  return values.filter((value) => !known.has(value)).slice(0, ENVIRONMENT_ROUTE_SAMPLE.effect);
}
