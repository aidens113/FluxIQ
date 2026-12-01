import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";

/** Every node of a view's tree, each parent before its children, in the order the client reported them. */
export function environmentViewNodes(view: EnvironmentView): EnvironmentNode[] {
  const nodes: EnvironmentNode[] = [];
  const stack = [...view.nodes].reverse();
  while (stack.length) {
    const node = stack.pop();
    if (!node) continue;
    nodes.push(node);
    for (let index = (node.children?.length ?? 0) - 1; index >= 0; index -= 1) {
      const child = node.children?.[index];
      if (child) stack.push(child);
    }
  }
  return nodes;
}
