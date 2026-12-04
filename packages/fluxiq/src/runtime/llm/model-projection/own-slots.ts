import type { JsonObject, JsonValue } from "../../../core/index.ts";

/**
 * Where a request's context (`../harness/context-packet.ts`) holds what Core or
 * the person wrote and no domain gave: the instructions, the policy, and the
 * tools, schemas and catalog a decision is held to. A schema may name a property
 * after anything, so it is never a projection's to read.
 */
const OWN_SLOTS: readonly (readonly string[])[] = [
  ["instructions"],
  ["policyGates"],
  ["evidenceLoop", "tools"],
  ["evidenceLoop", "decisionSchema"],
  ["evidenceLoop", "completionSchema"],
  ["flowBootstrap", "outputSchema"],
  ["flowBootstrap", "nodeCatalog"],
  ["flowBootstrap", "catalogNames"],
  ["flowBootstrap", "describedNodes"]
];

/**
 * A projected context with Core's own slots as the request had them, each in the
 * place it stood, since a provider's cache is kept by the order things are sent in.
 */
export function automationStudioLlmContextWithOwnSlots(context: JsonObject, projected: JsonObject): JsonObject {
  return OWN_SLOTS.reduce((out, path) => withSlot(context, out, path), projected);
}

function withSlot(from: JsonObject, to: JsonObject, [key, ...rest]: readonly string[]): JsonObject {
  if (key === undefined || !Object.hasOwn(from, key)) return to;
  const given = from[key]!;
  if (rest.length === 0) return { ...to, [key]: given };
  const inner = to[key];
  return isObject(given) && isObject(inner) ? { ...to, [key]: withSlot(given, inner, rest) } : to;
}

function isObject(value: JsonValue | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
