import type { JsonObject, JsonValue } from "../../../../../core/index.ts";
import { ENVIRONMENT_ROUTE_VERSION } from "../version.ts";

/** A recorded effect as it reads back: what the step brought and took away, and the context entries it went to and came from when it moved. */
export type EnvironmentRouteEffect = { added: readonly string[]; removed: readonly string[]; moved?: { to: readonly string[]; from: readonly string[] } };

/** The effect `signEnvironmentRouteEffect` wrote, or nothing when it is not one. */
export function readEnvironmentRouteEffect(effect: JsonObject): EnvironmentRouteEffect | undefined {
  const { v, added, removed, moved } = effect;
  if (v !== ENVIRONMENT_ROUTE_VERSION.effect || !isTexts(added) || !isTexts(removed)) return undefined;
  if (moved === undefined) return { added, removed };
  if (typeof moved !== "object" || moved === null || Array.isArray(moved) || !isTexts(moved.to) || !isTexts(moved.from)) return undefined;
  return { added, removed, moved: { to: moved.to, from: moved.from } };
}

function isTexts(value: JsonValue | undefined): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}
