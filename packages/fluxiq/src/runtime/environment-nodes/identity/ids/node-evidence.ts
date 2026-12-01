import { environmentNodeIdentityValue, type EnvironmentNodeIdentitySource } from "../record/index.ts";
import { environmentNodeWeightedAttributes, type EnvironmentNodeRules } from "../rules/index.ts";
import { prepareEnvironmentNodeIdentity, type PreparedEnvironmentNodeIdentity } from "../score/index.ts";
import { canonicalEnvironmentNodeKeyValue } from "./canonical-key-value.ts";

/**
 * What says which node a node is, read once: its weighted attributes prepared
 * for comparison, and `unscored`, the canonical value of each `idFrom` attribute
 * that carries no weight (in `idFrom` order, the empty string when absent or
 * secret), which no score reads.
 */
export type EnvironmentNodeEvidence = { prepared: PreparedEnvironmentNodeIdentity; unscored: readonly string[] };

export function environmentNodeEvidence(rules: Pick<EnvironmentNodeRules, "attributes" | "identity">, node: EnvironmentNodeIdentitySource): EnvironmentNodeEvidence {
  const weighted = environmentNodeWeightedAttributes(rules.attributes);
  const unscored = rules.identity.idFrom.filter((name) => !weighted.some((attribute) => attribute.name === name)).map((name) => canonicalEnvironmentNodeKeyValue(environmentNodeIdentityValue(node, name)));
  return { prepared: prepareEnvironmentNodeIdentity(rules, node), unscored };
}
