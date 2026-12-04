import { isEnvironmentNodeReference, type EnvironmentNode, type EnvironmentNodeAttributeMap, type EnvironmentNodeAttributeValue } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentNodeRules } from "../rules/index.ts";

/**
 * What a saved step keeps of its target: every attribute the node sent, declared
 * or not, so that weights can change later without capturing the node again.
 * Never the client's `ref`, another node's (an attribute declared a node reference), or an attribute the node marks secret.
 */
export type EnvironmentNodeIdentityRecord = { attributes: EnvironmentNodeAttributeMap };

/** The node's identity record. An undeclared attribute is kept at weight 0; a node reference is not an attribute of the node itself and is left out. */
export function environmentNodeIdentityRecord(rules: EnvironmentNodeRules, node: EnvironmentNode): EnvironmentNodeIdentityRecord {
  const secret = new Set(node.secret ?? []);
  const attributes: EnvironmentNodeAttributeMap = {};
  for (const [name, value] of Object.entries(node.attributes ?? {})) {
    if (secret.has(name) || value === undefined || value === null || isEnvironmentNodeReference(rules.attributes[name])) continue;
    attributes[name] = copyOf(value);
  }
  return { attributes };
}

function copyOf(value: EnvironmentNodeAttributeValue): EnvironmentNodeAttributeValue {
  if (Array.isArray(value)) return [...(value as readonly string[])];
  if (typeof value === "object") return { ...value };
  return value;
}
