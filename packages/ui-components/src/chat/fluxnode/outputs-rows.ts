// The rows a FluxNode run's outputs hold, for the answer turn's table. No DOM.

import type { ChatJsonObject, ChatJsonValue } from "../ports/index.ts";

const isObject = (value: unknown): value is ChatJsonObject => typeof value === "object" && value !== null && !Array.isArray(value);
const isRows = (value: unknown): value is ChatJsonObject[] => Array.isArray(value) && value.length > 0 && value.every(isObject);

/**
 * The records in `outputs`: the outputs themselves when they are a list of objects, else the first
 * property that is one. Absent when the outputs hold no such list (a plain answer, a single value).
 */
export function outputsRows(outputs: unknown): ChatJsonObject[] | undefined {
  if (isRows(outputs)) return outputs;
  if (!isObject(outputs)) return undefined;
  const found = Object.values(outputs as Record<string, ChatJsonValue>).find(isRows);
  return found;
}
