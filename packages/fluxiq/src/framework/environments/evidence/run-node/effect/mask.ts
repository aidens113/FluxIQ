import { deepFold, type DeepFoldStep } from "@fluxiq/contracts/core";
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
  const masked: EnvironmentView = { ...view, nodes: view.nodes.map((node) => deepFold(node, nodeWithout)) };
  if (view.context !== undefined) masked.context = Object.fromEntries(Object.entries(view.context).filter(([name]) => !mask.context.has(name)));
  return masked;

  function nodeWithout(node: EnvironmentNode): DeepFoldStep<EnvironmentNode, EnvironmentNode> {
    const names = mask.attributes.get(node.ref);
    const attributes = names === undefined ? node.attributes : Object.fromEntries(Object.entries(node.attributes).filter(([name]) => !names.has(name)));
    if (node.children === undefined) return { result: { ...node, attributes } };
    if (mask.children.has(node.ref)) return { result: { ...node, attributes, children: node.children.map((_child, at): EnvironmentNode => ({ ref: `${node.ref} #${at}`, attributes: {} })) } };
    return { inner: node.children, close: (children) => ({ ...node, attributes, children }) };
  }
}

/**
 * The mask for an act on the nodes with these refs. Nothing of those nodes or
 * of what is inside them is hidden, since the act may be what changed it; nor
 * are children that come and go by themselves where the act was on one of them
 * or beside them.
 */
export function environmentMaskBesides(mask: EnvironmentSelfChangeMask, view: EnvironmentView, actedOn: ReadonlySet<string>): EnvironmentSelfChangeMask {
  if (actedOn.size === 0 || (mask.attributes.size === 0 && mask.children.size === 0)) return mask;
  const within = new Set<string>();
  const near = new Set<string>();
  // Whether a node acted on is among these nodes or below them.
  deepFold<{ nodes: readonly EnvironmentNode[]; inside: boolean }, boolean>({ nodes: view.nodes, inside: false }, ({ nodes, inside }) => {
    const here = nodes.some(({ ref }) => actedOn.has(ref));
    const below = nodes.map((node) => ({ nodes: node.children ?? [], inside: inside || actedOn.has(node.ref) }));
    return {
      inner: below,
      close: (holds) => {
        nodes.forEach(({ ref }, at) => {
          const acted = below[at]!.inside;
          if (acted) within.add(ref);
          if (acted || here || holds[at]) near.add(ref);
        });
        return here || holds.includes(true);
      }
    };
  });
  return {
    ...mask,
    attributes: new Map([...mask.attributes].filter(([ref]) => !within.has(ref))),
    children: new Set([...mask.children].filter((ref) => !near.has(ref)))
  };
}
