import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";

/** A node of a view and its place in the view's tree (`nodes[1].children[0]`), the way a message names it without its ref. */
export type FoundViewNode = { node: EnvironmentNode; path: string };

/** The node of a view that holds `ref`, wherever it sits, with its place in the tree. */
export function findViewNode(view: EnvironmentView, ref: string): FoundViewNode | undefined {
  const search = (nodes: readonly EnvironmentNode[], at: string): FoundViewNode | undefined => {
    for (const [index, node] of nodes.entries()) {
      const path = `${at}[${index}]`;
      if (node.ref === ref) return { node, path };
      const inside = search(node.children ?? [], `${path}.children`);
      if (inside !== undefined) return inside;
    }
    return undefined;
  };
  return search(view.nodes, "nodes");
}
