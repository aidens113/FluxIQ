import { createHash } from "node:crypto";
import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import { ENVIRONMENT_ROUTE_LIST_SEPARATOR } from "./list-separator.ts";

/**
 * What a route state says, as the hashes a signature and an effect are both
 * made of, so the two read one state the same way. A Flow that keeps them keeps
 * no text of the view.
 *
 * - `controls`: each distinct control name's hash, spacing and case aside, sorted.
 * - `context`: each context entry as `<name hash>:<shape hash>`, sorted. A value's
 *   shape is the value with every number read as `#`, so two items of one kind
 *   ("Order 12", "Order 13") are one place.
 */
export type EnvironmentRouteFeatures = { readonly controls: readonly string[]; readonly context: readonly string[] };

export function environmentRouteFeatures(state: JsonObject): EnvironmentRouteFeatures {
  const view = isObject(state.view) ? state.view : {};
  const controls = typeof view.controls === "string" ? view.controls.split(ENVIRONMENT_ROUTE_LIST_SEPARATOR).map(normal).filter(Boolean) : [];
  const context = isObject(view.context) ? Object.entries(view.context) : [];
  return {
    controls: [...new Set(controls.map(hash))].sort(),
    context: [...new Set(context.map(([name, value]) => `${hash(normal(name))}:${hash(normal(String(value)).replace(/\d+/gu, "#"))}`))].sort()
  };
}

function normal(text: string): string {
  return text.replace(/\s+/gu, " ").trim().toLowerCase();
}

function hash(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 8);
}

function isObject(value: JsonValue | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
