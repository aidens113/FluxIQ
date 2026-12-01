import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";

/** The node of a view that holds `ref`, wherever it sits. */
export function findViewNode(view: EnvironmentView, ref: string): EnvironmentNode | undefined {
  const search = (nodes: readonly EnvironmentNode[]): EnvironmentNode | undefined => {
    for (const node of nodes) {
      if (node.ref === ref) return node;
      const inside = search(node.children ?? []);
      if (inside !== undefined) return inside;
    }
    return undefined;
  };
  return search(view.nodes);
}
