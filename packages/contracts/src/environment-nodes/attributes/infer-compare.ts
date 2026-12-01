import type { EnvironmentNodeCompare } from "../compare.ts";
import type { EnvironmentNodeAttributeValue } from "../node/index.ts";

/** How a value is compared when its attribute names no comparison: text for a string, a set for a list, pairs for a map, bounds for a box, exact for a number or flag. */
export function inferEnvironmentNodeCompare(value: EnvironmentNodeAttributeValue): EnvironmentNodeCompare {
  if (typeof value === "string") return "text";
  if (typeof value === "number" || typeof value === "boolean") return "exact";
  if (Array.isArray(value)) return "set";
  const box = value as Record<string, unknown>;
  const isBox = ["x", "y", "width", "height"].every((key) => typeof box[key] === "number");
  return isBox ? "bounds" : "pairs";
}
