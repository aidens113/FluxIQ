import type { EnvironmentNodeAttributeValue } from "@fluxiq/contracts/environment-nodes";
import { environmentNodeIdentityValue, environmentNodeWeightedAttributes, type EnvironmentNodeIdentitySource, type EnvironmentNodeRules } from "../../../runtime/environment-nodes/index.ts";

/**
 * Whether two nodes, or a node and a saved identity, are one identity: every
 * attribute that forms an id or weighs in matching holds the same value on
 * both. What a person approved is acted on only while this holds, on the live
 * path and on a replayed step alike.
 */
export function environmentSameIdentity(rules: EnvironmentNodeRules, left: EnvironmentNodeIdentitySource, right: EnvironmentNodeIdentitySource): boolean {
  const names = new Set([...rules.identity.idFrom, ...environmentNodeWeightedAttributes(rules.attributes).map(({ name }) => name)]);
  for (const name of names) if (canonical(environmentNodeIdentityValue(left, name)) !== canonical(environmentNodeIdentityValue(right, name))) return false;
  return true;
}

function canonical(value: EnvironmentNodeAttributeValue | undefined): string {
  if (value === undefined) return "";
  if (typeof value !== "object" || Array.isArray(value)) return JSON.stringify(value);
  return JSON.stringify(Object.entries(value).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)));
}
