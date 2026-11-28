import { canonicalJson } from "./canonical.ts";
import { isJsonValue } from "./value.ts";

/** Complete JSON text for diagnostics, or an explicit description of invalid JSON. */
export function describeJsonValue(value: unknown): string {
  return isJsonValue(value) ? canonicalJson(value) : "a non-JSON value";
}
