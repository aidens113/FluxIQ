import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";

/**
 * A view as Core may keep it: every attribute a node marks secret is dropped,
 * value and all, so a recording or a stored input never holds one. The names
 * stay in `secret`, which says only that something was withheld.
 */
export function environmentViewWithoutSecrets(view: EnvironmentView): EnvironmentView {
  return { ...view, nodes: view.nodes.map(screened) };
}

function screened(node: EnvironmentNode): EnvironmentNode {
  const secret = new Set(node.secret ?? []);
  const attributes = secret.size === 0 ? node.attributes : Object.fromEntries(Object.entries(node.attributes).filter(([name]) => !secret.has(name)));
  return { ...node, attributes, ...(node.children === undefined ? {} : { children: node.children.map(screened) }) };
}
