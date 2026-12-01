import { environmentNodeIdentityValue, type EnvironmentNodeIdentitySource } from "../record/index.ts";
import type { EnvironmentNodeRules } from "../rules/index.ts";
import { canonicalEnvironmentNodeKeyValue } from "./canonical-key-value.ts";

/**
 * The parts an environment node's id is hashed from, under the key Core holds
 * (`mintEnvironmentNodeId`): the environment id, then each `idFrom` attribute in
 * declared order, each as a canonical string tagged with its type so that no
 * two values share a spelling. An absent attribute, and one the node marks
 * secret, are the empty string.
 */
export function environmentNodeKeyParts(rules: EnvironmentNodeRules, node: EnvironmentNodeIdentitySource): string[] {
  return [rules.environmentId, ...rules.identity.idFrom.map((name) => canonicalEnvironmentNodeKeyValue(environmentNodeIdentityValue(node, name)))];
}
