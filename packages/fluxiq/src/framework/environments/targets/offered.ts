import type { EnvironmentAction, EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";

/**
 * Where an action may be run: on a node that lists it, or, for an action its
 * definition offers on every shown node (`offeredOn`, one that only observes),
 * on any node not in a hidden part of the view. A definition is refused when it
 * gives that to anything that can change the environment, and it is checked
 * again here.
 */
export const environmentOffered = Object.freeze({
  /** Whether the action needs no node to list it. */
  anywhere(action: EnvironmentAction): boolean {
    return action.offeredOn === "shown" && action.returns === "data" && action.lasting === undefined && action.consequences === undefined;
  },
  /** Whether a node of `view`, found again rather than named by the model, offers the action. */
  on(actionName: string, action: EnvironmentAction, view: EnvironmentView, node: EnvironmentNode): boolean {
    if ((node.actions ?? []).includes(actionName)) return true;
    return environmentOffered.anywhere(action) && standsShown(view.nodes, node);
  }
});

/** Whether `node` is in the tree with nothing hidden at or above it. */
function standsShown(nodes: readonly EnvironmentNode[], node: EnvironmentNode): boolean {
  return nodes.some((each) => each.hidden !== true && (each === node || standsShown(each.children ?? [], node)));
}
