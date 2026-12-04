import type { EnvironmentNodeAttributes } from "@fluxiq/contracts/environment-nodes";
import { ENVIRONMENT_NODE_IDENTITY_DEFAULTS } from "../defaults.ts";
import { EnvironmentNodeCandidateIndex } from "../match/index.ts";
import type { EnvironmentNodeRules } from "../rules/index.ts";
import { scorePreparedEnvironmentNode, type PreparedEnvironmentNodeIdentity } from "../score/index.ts";
import { environmentNodesContradict } from "./contradiction.ts";
import { InOrder } from "./in-order.ts";
import type { EnvironmentNodeEvidence } from "./node-evidence.ts";
import { EnvironmentNodeUniqueIndex } from "./unique/index.ts";

/** A node as continuity sees it: the digest of its identity key, and its evidence (`environmentNodeEvidence`). */
export type EnvironmentNodeKeyed = EnvironmentNodeEvidence & { key: string };

/**
 * Which node of the previous view each node of the current view is, so it keeps
 * that node's id. Two nodes the environment itself tells apart
 * (`environmentNodesContradict`: an exact value, or an unweighted `idFrom`
 * value, that differs) are never paired, by any of the rules below, and are
 * neither a match nor a rival for one another. Otherwise a key held by one node
 * in each view is the same node. Nodes sharing a key are told apart by the
 * weighted attributes their key does not already fix (their `idFrom` values
 * are the same by construction). What those cannot tell apart, true ties, pairs
 * in occurrence order: each node left takes the first node left that the
 * scorer does not reject, scored both ways over those attributes. A side with
 * none of them has nothing to score; any other side scoring under `sameNodeAt`
 * rejects the pair. A rejected node is not the same node, so it gets a new id
 * and its predecessor's is retired: a key never hands an id to a node the
 * scorer turned down, and two nodes sharing a key are never paired again
 * across keys. A node whose key changed is scored against the previous view's
 * unpaired nodes of other keys and is paired only on a match that is
 * unambiguous both ways at or above `sameNodeAt`.
 */
export function pairEnvironmentNodes<C extends EnvironmentNodeKeyed, P extends EnvironmentNodeKeyed>(rules: EnvironmentNodeRules, current: readonly C[], previous: readonly P[]): Map<C, P> {
  const pairs = new Map<C, P>();
  const taken = new Set<P>();
  const earlierByKey = groupByKey(previous);
  let withinKey: EnvironmentNodeRules | undefined;
  for (const [key, group] of groupByKey(current)) {
    const earlier = earlierByKey.get(key);
    if (!earlier) continue;
    const [only] = group;
    const [onlyEarlier] = earlier;
    if (group.length === 1 && earlier.length === 1 && only && onlyEarlier && !environmentNodesContradict(only, onlyEarlier)) {
      pair(pairs, taken, only, onlyEarlier);
      continue;
    }
    withinKey ??= beyondKey(rules);
    pairByScore(withinKey, group, earlier, pairs, taken, false);
    const restCurrent = group.filter((node) => !pairs.has(node));
    const restPrevious = earlier.filter((node) => !taken.has(node));
    pairTies(withinKey, restCurrent, restPrevious, pairs, taken);
  }
  pairByScore(rules, current.filter((node) => !pairs.has(node)), previous.filter((node) => !taken.has(node)), pairs, taken, true);
  return pairs;
}

/** Pairs on a match unambiguous both ways. `acrossKeys` keeps two nodes of one key apart, as their key's own pairing already judged them. */
function pairByScore<C extends EnvironmentNodeKeyed, P extends EnvironmentNodeKeyed>(rules: EnvironmentNodeRules, current: readonly C[], previous: readonly P[], pairs: Map<C, P>, taken: Set<P>, acrossKeys: boolean): void {
  if (!current.length || !previous.length) return;
  const earlier = new EnvironmentNodeUniqueIndex(rules, previous);
  const later = new EnvironmentNodeUniqueIndex(rules, current);
  current.forEach((node, position) => {
    const forward = earlier.find(node, acrossKeys);
    const partner = forward === undefined ? undefined : previous[forward];
    if (forward === undefined || !partner || later.find(partner, acrossKeys) !== position) return;
    pair(pairs, taken, node, partner);
    earlier.take(forward);
    later.take(position);
  });
}

/** How many of the nodes left are read in order before the candidate index is asked. */
const READ_IN_ORDER = 16;

/**
 * The true ties left in one key, in occurrence order: each current node takes
 * the first previous node left that the scorer does not reject (see
 * `pairEnvironmentNodes`). With `sameNodeAt` above 0, a node with no evidence
 * beyond the key ties only another such node (any score against nothing is 0),
 * and one with evidence only a node that could score `sameNodeAt` against it:
 * mostly one of the first left, which are read in order, else one the candidate
 * index finds without reading the rest. At or below 0, a score of nothing
 * already clears the bar, so the nodes left are read in order. Nodes of one twin
 * class read alike in every weighted attribute and share their key, so a
 * contradiction holds for all of them or none; a node with no evidence beyond
 * the key has nothing that could contradict.
 */
function pairTies<C extends EnvironmentNodeKeyed, P extends EnvironmentNodeKeyed>(rules: EnvironmentNodeRules, current: readonly C[], previous: readonly P[], pairs: Map<C, P>, taken: Set<P>): void {
  if (!current.length || !previous.length) return;
  const sameNodeAt = rules.identity.sameNodeAt ?? ENVIRONMENT_NODE_IDENTITY_DEFAULTS.sameNodeAt;
  const tie = (node: C, partner: P) =>
    !environmentNodesContradict(node, partner) && holds(rules, sameNodeAt, node.prepared, partner.prepared) && holds(rules, sameNodeAt, partner.prepared, node.prepared);
  /** The first place left that ties, among the first `most` left: `unread` where none of those does and more are left. */
  const inOrder = (node: C, of: InOrder<P>, most: number): number | "unread" | undefined => {
    let read = 0;
    for (let place = of.next(0); place !== undefined; place = of.next(place + 1)) {
      if (read === most) return "unread";
      read += 1;
      if (tie(node, of.item(place))) return place;
    }
    return undefined;
  };
  const take = (node: C, of: InOrder<P>, place: number): void => {
    pair(pairs, taken, node, of.item(place));
    of.take(place);
  };
  if (sameNodeAt <= 0) {
    const left = new InOrder(previous);
    for (const node of current) {
      const place = inOrder(node, left, Number.POSITIVE_INFINITY);
      if (typeof place === "number") take(node, left, place);
    }
    return;
  }
  const bare = new InOrder(previous.filter((node) => !hasEvidence(rules, node.prepared)));
  const evidentNodes = previous.filter((node) => hasEvidence(rules, node.prepared));
  const evident = new InOrder(evidentNodes);
  let index: EnvironmentNodeCandidateIndex | undefined;
  // Candidates with one identity come as one entry, and tie or not together; each entry keeps the first of its members still left.
  const twinAt = new Map<readonly number[], number>();
  const firstLeft = (positions: readonly number[]): number | undefined => {
    let at = twinAt.get(positions) ?? 0;
    while (at < positions.length && !evident.isLeft(positions[at]!)) at += 1;
    twinAt.set(positions, at);
    return positions[at];
  };
  for (const node of current) {
    if (!hasEvidence(rules, node.prepared)) {
      const place = bare.next(0);
      if (place !== undefined) take(node, bare, place);
      continue;
    }
    let first = inOrder(node, evident, READ_IN_ORDER);
    if (first === "unread") {
      first = undefined;
      index ??= new EnvironmentNodeCandidateIndex(rules, evidentNodes.map((each) => each.prepared));
      for (const { positions } of index.reachable(node.prepared, sameNodeAt)) {
        const at = firstLeft(positions);
        if (at === undefined || (first !== undefined && at >= first) || !tie(node, evident.item(at))) continue;
        first = at;
      }
    }
    if (first !== undefined) take(node, evident, first);
  }
}

/** Whether `saved` scored against `candidate` clears `sameNodeAt`. A saved side with no weighted attribute has nothing to score, so it rejects nothing. */
function holds(rules: EnvironmentNodeRules, sameNodeAt: number, saved: PreparedEnvironmentNodeIdentity, candidate: PreparedEnvironmentNodeIdentity): boolean {
  const score = scorePreparedEnvironmentNode(rules, saved, candidate, false);
  return score.possibleScore === 0 || score.normalizedScore >= sameNodeAt;
}

function hasEvidence(rules: EnvironmentNodeRules, prepared: PreparedEnvironmentNodeIdentity): boolean {
  return scorePreparedEnvironmentNode(rules, prepared, new Map(), false).possibleScore > 0;
}

/** The rules without the attributes a shared key already makes equal. */
function beyondKey(rules: EnvironmentNodeRules): EnvironmentNodeRules {
  const fixed = new Set(rules.identity.idFrom);
  const attributes: EnvironmentNodeAttributes = Object.fromEntries(Object.entries(rules.attributes).filter(([name]) => !fixed.has(name)));
  return { ...rules, attributes };
}

function pair<C, P>(pairs: Map<C, P>, taken: Set<P>, node: C, partner: P): void {
  pairs.set(node, partner);
  taken.add(partner);
}

function groupByKey<T extends EnvironmentNodeKeyed>(nodes: readonly T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const node of nodes) {
    const group = groups.get(node.key);
    if (group) group.push(node);
    else groups.set(node.key, [node]);
  }
  return groups;
}
