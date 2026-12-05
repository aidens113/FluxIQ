import { environmentNodeSecretNames, type EnvironmentNode, type EnvironmentNodeAttributeValue, type EnvironmentNodeAttributes } from "@fluxiq/contracts/environment-nodes";

/** The attributes of a node the model reads: declared (unless `showToModel: false`), present, not secret on this node, in the table's declared order. */
export function shownEnvironmentAttributes(node: EnvironmentNode, attributes: EnvironmentNodeAttributes): { name: string; value: EnvironmentNodeAttributeValue }[] {
  const isSecret = environmentNodeSecretNames(node as unknown as Record<string, unknown>);
  const out: { name: string; value: EnvironmentNodeAttributeValue }[] = [];
  for (const [name, declaration] of Object.entries(attributes)) {
    if (declaration.showToModel === false) continue;
    if (!Object.hasOwn(node.attributes, name) || isSecret?.(name)) continue;
    out.push({ name, value: node.attributes[name]! });
  }
  return out;
}
