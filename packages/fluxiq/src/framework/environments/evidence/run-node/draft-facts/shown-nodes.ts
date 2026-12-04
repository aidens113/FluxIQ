import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";

/** Every node of a view with nothing hidden at or above it, each before its children. */
export function environmentShownNodes(view: EnvironmentView): EnvironmentNode[] {
  const out: EnvironmentNode[] = [];
  // What is left to visit, the next one last: a list rather than calls inside calls, so depth never matters.
  const left = [...view.nodes].reverse();
  for (let node = left.pop(); node !== undefined; node = left.pop()) {
    if (node.hidden === true) continue;
    out.push(node);
    const children = node.children ?? [];
    for (let at = children.length - 1; at >= 0; at -= 1) left.push(children[at]!);
  }
  return out;
}
