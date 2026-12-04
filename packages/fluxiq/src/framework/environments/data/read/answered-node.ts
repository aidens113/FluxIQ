import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import { environmentSavedNode } from "../../targets/index.ts";

/** Whether a value a client answered is an environment node: attributes, beside its client's ref or a mark of what is secret on it, or alone. */
export function isEnvironmentAnsweredNode(value: JsonValue | undefined): value is JsonObject {
  if (!isRecord(value) || !isRecord(value.attributes)) return false;
  return typeof value.ref === "string" || Object.hasOwn(value, "secret") || environmentSavedNode(value) !== undefined;
}

function isRecord(value: JsonValue | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
