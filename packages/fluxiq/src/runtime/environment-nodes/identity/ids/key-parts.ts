import type { EnvironmentNodeAttributeValue } from "@fluxiq/contracts/environment-nodes";
import { environmentNodeIdentityValue, type EnvironmentNodeIdentitySource } from "../record/index.ts";
import type { EnvironmentNodeRules } from "../rules/index.ts";

/**
 * The parts an environment node's id is hashed from, under the key Core holds
 * (`mintEnvironmentNodeId`): the environment id, then each `idFrom` attribute in
 * declared order, each as a canonical string tagged with its type so that no
 * two values share a spelling. An absent attribute, and one the node marks
 * secret, are the empty string.
 */
export function environmentNodeKeyParts(rules: EnvironmentNodeRules, node: EnvironmentNodeIdentitySource): string[] {
  return [rules.environmentId, ...rules.identity.idFrom.map((name) => canonical(environmentNodeIdentityValue(node, name)))];
}

function canonical(value: EnvironmentNodeAttributeValue | undefined): string {
  if (value === undefined) return "";
  if (typeof value === "string") return `s:${value}`;
  if (typeof value === "number") return `n:${String(value)}`;
  if (typeof value === "boolean") return `b:${String(value)}`;
  if (Array.isArray(value)) return `l:${JSON.stringify(value)}`;
  const entries = Object.entries(value).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  return `o:${JSON.stringify(entries)}`;
}
