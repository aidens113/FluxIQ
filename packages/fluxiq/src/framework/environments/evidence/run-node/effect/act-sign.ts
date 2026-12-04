import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { environmentNodeEvidence, environmentNodeIdentityValue, environmentNodesContradict, environmentViewNodes, type EnvironmentNodeRules } from "../../../../../runtime/environment-nodes/index.ts";
import type { EnvironmentSelfChangeMask } from "./mask.ts";
import { environmentViewsUnchanged } from "./unchanged.ts";

/**
 * Whether a later view shows, by a sign only the act explains, that it took
 * effect: a node it was on now stands chosen and did not before (the one thing
 * an environment declares an act on a node does to it, `state: "chosen"`), and
 * nothing else of the view is otherwise, that node's other words among it. A view
 * that went elsewhere, lost the node, writes it otherwise or changed around it
 * may be what something else did, and is no sign.
 */
export function environmentActSign(rules: EnvironmentNodeRules, mask: EnvironmentSelfChangeMask, before: EnvironmentView, after: EnvironmentView, targets: readonly EnvironmentNode[]): boolean {
  if (!environmentViewsUnchanged(rules, mask, before, after, new Set(targets.map(({ ref }) => ref)), "acted_on_states")) return false;
  const standing = new Map(environmentViewNodes(after).map((node) => [node.ref, node]));
  return targets.some((was) => {
    const now = standing.get(was.ref);
    if (now === undefined || environmentNodesContradict(environmentNodeEvidence(rules, was), environmentNodeEvidence(rules, now))) return false;
    return Object.entries(rules.attributes).some(([name, { state }]) => state === "chosen" && mask.attributes.get(was.ref)?.has(name) !== true
      && environmentNodeIdentityValue(was, name) !== true && environmentNodeIdentityValue(now, name) === true);
  });
}
