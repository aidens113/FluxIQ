import type { JsonObject, JsonValue } from "../../../../../core/index.ts";

/** Own writes preserve prototype-named aliases as ordinary data fields. */
export function recordWithFields(source: JsonObject, fields: ReadonlyArray<readonly [string, JsonValue]>): JsonObject {
  const data = { ...source };
  for (const [key, value] of fields) Object.defineProperty(data, key, { value, enumerable: true, configurable: true, writable: true });
  return data;
}
