import type { JsonObject, JsonValue } from "../../../../../core/index.ts";

/**
 * What a saved Flow's step answered, from the outputs the engine keeps: each
 * plain value (a status, a message, an error), and each list as how many rows it
 * held. What the dispatch answered stands under `result`. Nothing else is
 * taken: a row may carry a target's identity record, which no model reads.
 */
export function environmentStepFacts(outputs: JsonObject): JsonObject {
  const facts = plainFacts(outputs);
  const answered = outputs.result;
  return isObject(answered) ? { ...facts, ...plainFacts(answered) } : facts;
}

function plainFacts(values: JsonObject): JsonObject {
  const facts: JsonObject = {};
  for (const [name, value] of Object.entries(values)) {
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") facts[name] = value;
    else if (Array.isArray(value)) facts[name] = { captured: value.length };
  }
  return facts;
}

function isObject(value: JsonValue | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
