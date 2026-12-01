import type { EnvironmentNode, EnvironmentNodeAttributeValue, EnvironmentNodeAttributes } from "@fluxiq/contracts/environment-nodes";

/** The attributes of a node the model reads: declared `showToModel`, present, not secret on this node, in the table's declared order. */
export function shownEnvironmentAttributes(node: EnvironmentNode, attributes: EnvironmentNodeAttributes): { name: string; value: EnvironmentNodeAttributeValue }[] {
  const out: { name: string; value: EnvironmentNodeAttributeValue }[] = [];
  for (const [name, declaration] of Object.entries(attributes)) {
    if (declaration.showToModel !== true) continue;
    if (!Object.hasOwn(node.attributes, name) || (node.secret ?? []).includes(name)) continue;
    out.push({ name, value: node.attributes[name]! });
  }
  return out;
}
