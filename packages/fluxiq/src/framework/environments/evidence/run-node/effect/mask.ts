import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";

/**
 * What a client's environment was seen changing with nothing done: attributes
 * of nodes, nodes whose children come and go in place, and facts of the whole
 * view. Nodes are told by the client's own ref, which never leaves Core.
 */
export type EnvironmentSelfChangeMask = { attributes: ReadonlyMap<string, ReadonlySet<string>>; children: ReadonlySet<string>; context: ReadonlySet<string> };

/** A mask that hides nothing. */
export const ENVIRONMENT_NO_SELF_CHANGES: EnvironmentSelfChangeMask = { attributes: new Map(), children: new Set(), context: new Set() };

/** The view without what changes by itself; the same view where nothing does. Children that come and go in place are left as their number. */
export function environmentViewWithoutSelfChanges(view: EnvironmentView, mask: EnvironmentSelfChangeMask): EnvironmentView {
  if (mask.attributes.size === 0 && mask.children.size === 0 && mask.context.size === 0) return view;
  const masked: EnvironmentView = { ...view, nodes: view.nodes.map(nodeWithout) };
  if (view.context !== undefined) masked.context = Object.fromEntries(Object.entries(view.context).filter(([name]) => !mask.context.has(name)));
  return masked;

  function nodeWithout(node: EnvironmentNode): EnvironmentNode {
    const names = mask.attributes.get(node.ref);
    const attributes = names === undefined ? node.attributes : Object.fromEntries(Object.entries(node.attributes).filter(([name]) => !names.has(name)));
    if (node.children === undefined) return { ...node, attributes };
    const children = mask.children.has(node.ref) ? node.children.map((_child, at): EnvironmentNode => ({ ref: `${node.ref} #${at}`, attributes: {} })) : node.children.map(nodeWithout);
    return { ...node, attributes, children };
  }
}

/**
 * The mask for an act on the nodes with these refs. Children that come and go by
 * themselves count again where the act was on one of them or beside them, since
 * they may be what it changed.
 */
export function environmentMaskBesides(mask: EnvironmentSelfChangeMask, view: EnvironmentView, actedOn: ReadonlySet<string>): EnvironmentSelfChangeMask {
  if (mask.children.size === 0) return mask;
  const near = new Set<string>();
  const visit = (nodes: readonly EnvironmentNode[], above: readonly string[]): void => {
    if (nodes.some(({ ref }) => actedOn.has(ref))) for (const ref of [...above, ...nodes.map((node) => node.ref)]) near.add(ref);
    for (const node of nodes) visit(node.children ?? [], [...above, node.ref]);
  };
  visit(view.nodes, []);
  return { ...mask, children: new Set([...mask.children].filter((ref) => !near.has(ref))) };
}
