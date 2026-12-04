import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";

/** A node of a view and its place in the view's tree (`nodes[1].children[0]`), the way a message names it without its ref. */
export type FoundViewNode = { node: EnvironmentNode; path: string };

/** A list of nodes being searched, and which of them is next. */
type Open = { nodes: readonly EnvironmentNode[]; next: number };

/** The node of a view that holds `ref`, wherever it sits, with its place in the tree. */
export function findViewNode(view: EnvironmentView, ref: string): FoundViewNode | undefined {
  // The lists still open, outermost first: a list rather than calls inside calls, so depth never matters.
  const open: Open[] = [{ nodes: view.nodes, next: 0 }];
  for (let at = open.at(-1); at !== undefined; at = open.at(-1)) {
    const node = at.nodes[at.next];
    if (node === undefined) {
      open.pop();
      continue;
    }
    at.next += 1;
    if (node.ref === ref) return { node, path: `nodes${open.map(({ next }) => `[${next - 1}]`).join(".children")}` };
    open.push({ nodes: node.children ?? [], next: 0 });
  }
  return undefined;
}
