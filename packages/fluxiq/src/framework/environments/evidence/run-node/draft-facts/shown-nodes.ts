import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";

/** Every node of a view with nothing hidden at or above it, each before its children. */
export function environmentShownNodes(view: EnvironmentView): EnvironmentNode[] {
  const out: EnvironmentNode[] = [];
  const visit = (nodes: readonly EnvironmentNode[]): void => {
    for (const node of nodes) {
      if (node.hidden === true) continue;
      out.push(node);
      visit(node.children ?? []);
    }
  };
  visit(view.nodes);
  return out;
}
