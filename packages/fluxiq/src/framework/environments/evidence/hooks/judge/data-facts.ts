import type { JsonObject, JsonValue } from "../../../../../core/index.ts";

/**
 * A read's data as a judge is told it. Rows are never copied: a judge is given
 * every row whole, with each read's account, beside this. A preview
 * (`../../../data/`) keeps what it says of the read (how many rows, how much of
 * the list they cover, the columns, what conditions left out); a plain list of
 * rows keeps its count. A value that is not rows is what the read found, so it
 * is kept as it was answered.
 */
export function environmentDataFacts(data: JsonValue): JsonValue {
  if (Array.isArray(data)) return data.length > 0 && data.every(isObject) ? { captured: data.length } : data;
  if (!isObject(data) || typeof data.captured !== "number" || !Array.isArray(data.rows)) return data;
  const said: JsonObject = {};
  for (const name of ["captured", "coverage", "columns", "asked", "namesReadAsOtherColumns"] as const) if (data[name] !== undefined) said[name] = data[name];
  if (isObject(data.leftOutByConditions) && data.leftOutByConditions.total !== undefined) said.leftOutByConditions = data.leftOutByConditions.total;
  return said;
}

function isObject(value: JsonValue | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
