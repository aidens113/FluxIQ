import { environmentNodeAttributeCompare, type EnvironmentNode } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentNodeRules } from "../../../../../runtime/environment-nodes/index.ts";

/**
 * What a node says that an act could change: everything but where it stands
 * and is drawn, unless the model is shown that too.
 */
export function environmentNodeReading(rules: Pick<EnvironmentNodeRules, "attributes">, node: EnvironmentNode): string {
  const attributes = Object.entries(node.attributes).filter(([name, value]) => {
    const declaration = Object.hasOwn(rules.attributes, name) ? rules.attributes[name] : undefined;
    if (declaration?.showToModel === true) return true;
    const compare = environmentNodeAttributeCompare(declaration, value);
    return compare !== "bounds" && compare !== "path";
  });
  return JSON.stringify([attributes.sort(([left], [right]) => (left < right ? -1 : 1)), [...(node.actions ?? [])].sort(), node.hidden === true, [...(node.secret ?? [])].sort()]);
}
