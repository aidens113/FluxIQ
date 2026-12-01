import { environmentNodeAttributeCompare } from "@fluxiq/contracts/environment-nodes";
import { prepareEnvironmentNodeAttribute, type PreparedEnvironmentNodeAttribute } from "../../../target-matching/attribute-comparison/index.ts";
import { environmentNodeIdentityValue, type EnvironmentNodeIdentitySource } from "../record/index.ts";
import { environmentNodeWeightedAttributes, type EnvironmentNodeRules } from "../rules/index.ts";

/**
 * A node's weighted attributes, each read once for its comparison: the declared
 * one, else the one its own value implies; a path splits at the characters the
 * attribute declares as separators. An attribute with nothing to compare,
 * and one with no weight, is left out.
 */
export type PreparedEnvironmentNodeIdentity = ReadonlyMap<string, PreparedEnvironmentNodeAttribute>;

export function prepareEnvironmentNodeIdentity(rules: Pick<EnvironmentNodeRules, "attributes">, source: EnvironmentNodeIdentitySource): PreparedEnvironmentNodeIdentity {
  const prepared = new Map<string, PreparedEnvironmentNodeAttribute>();
  for (const { name, declaration } of environmentNodeWeightedAttributes(rules.attributes)) {
    const value = environmentNodeIdentityValue(source, name);
    if (value === undefined) continue;
    const ready = prepareEnvironmentNodeAttribute(environmentNodeAttributeCompare(declaration, value), value, declaration.separators);
    if (ready) prepared.set(name, ready);
  }
  return prepared;
}
