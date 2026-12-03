import { matchPreparedEnvironmentNode, prepareEnvironmentNodeIdentity, type EnvironmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import type { EnvironmentNode } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentSight, EnvironmentSightTarget } from "./sight.ts";

/** A target and the view it stands in; `null` where nothing says what the client showed. */
export type EnvironmentPlacedTarget = { target: EnvironmentSightTarget; sight: EnvironmentSight | null };

/**
 * Whether two targets, each in the view its command was sent on, are one node.
 *
 * - In one and the same view, they are one by their ref.
 * - In two views, each is the one the identity engine finds for the other there
 *   (`matchEnvironmentNode`'s rule, the one a saved step's target is found by): a node that moved
 *   or goes by another ref is still found. A node the other view has no match for, or several, is
 *   not it: never a guess, and never the node that happens to have its old ref.
 * - Where either view is unknown, only the same ref says they may be one.
 */
export function environmentSameTarget(rules: EnvironmentNodeRules, left: EnvironmentPlacedTarget, right: EnvironmentPlacedTarget): boolean {
  if (left.sight === null || right.sight === null || left.sight.digest === right.sight.digest) return left.target.ref === right.target.ref;
  if (left.target.node === undefined || right.target.node === undefined) return false;
  return found(rules, left.target.node, right.sight) === right.target.node && found(rules, right.target.node, left.sight) === left.target.node;
}

function found(rules: EnvironmentNodeRules, node: EnvironmentNode, sight: EnvironmentSight): EnvironmentNode | undefined {
  const match = matchPreparedEnvironmentNode(rules, prepareEnvironmentNodeIdentity(rules, node), sight.prepared(rules));
  return match.status === "matched" ? sight.nodes[match.index] : undefined;
}
