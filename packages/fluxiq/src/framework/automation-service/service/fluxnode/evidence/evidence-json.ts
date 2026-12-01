// A record Core keeps, as the JSON object the evidence carries it as: what JSON would say of it (no `undefined`
// members, no functions), so the contract's JSON object schema reads it back unchanged.

import type { JsonObject } from "../../../../../core/index.ts";

export function fluxNodeEvidenceJson(value: unknown): JsonObject {
  const json: unknown = JSON.parse(JSON.stringify(value ?? {}));
  return typeof json === "object" && json !== null && !Array.isArray(json) ? json as JsonObject : { value: json as JsonObject[string] };
}
