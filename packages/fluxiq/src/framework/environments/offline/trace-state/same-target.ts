import { ENVIRONMENT_NODE_IDENTITY_DEFAULTS, environmentNodeScoreLeads, scorePreparedEnvironmentNode, type EnvironmentNodeRules, type PreparedEnvironmentNodeIdentity } from "../../../../runtime/environment-nodes/index.ts";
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
  const here = { node: left.target.node, sight: left.sight, identity: left.sight.identity(rules, left.target.node) };
  const there = { node: right.target.node, sight: right.sight, identity: right.sight.identity(rules, right.target.node) };
  if (!couldBe(rules, here.identity, there) || !couldBe(rules, there.identity, here)) return false;
  return there.sight.found(rules, here.identity) === there.node && here.sight.found(rules, there.identity) === here.node;
}

/** A node in its view, as identity compares it. */
type Placed = { node: EnvironmentNode; sight: EnvironmentSight; identity: PreparedEnvironmentNodeIdentity };

/** Whether the search for `identity` in the node's view could find the node: it scores enough, and leads any other there that reads exactly as `identity`. */
function couldBe(rules: EnvironmentNodeRules, identity: PreparedEnvironmentNodeIdentity, { node, sight, identity: own }: Placed): boolean {
  const score = (candidate: PreparedEnvironmentNodeIdentity): number => scorePreparedEnvironmentNode(rules, identity, candidate, false).normalizedScore;
  const scored = score(own);
  if (scored < (rules.identity.sameNodeAt ?? ENVIRONMENT_NODE_IDENTITY_DEFAULTS.sameNodeAt)) return false;
  const twin = sight.twinOf(rules, identity);
  if (twin === undefined || twin === node) return true;
  const asTwin = scorePreparedEnvironmentNode(rules, identity, identity, false);
  return asTwin.totalScore <= 0 || environmentNodeScoreLeads(scored, asTwin.normalizedScore, rules.identity.ambiguousWithin ?? ENVIRONMENT_NODE_IDENTITY_DEFAULTS.ambiguousWithin);
}
