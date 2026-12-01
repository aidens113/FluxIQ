import type { EnvironmentNodeAttributes } from "@fluxiq/contracts/environment-nodes";
import { ENVIRONMENT_NODE_IDENTITY_DEFAULTS } from "../defaults.ts";
import { EnvironmentNodeCandidateIndex, matchIndexedEnvironmentNode } from "../match/index.ts";
import type { EnvironmentNodeRules } from "../rules/index.ts";
import { scorePreparedEnvironmentNode, type PreparedEnvironmentNodeIdentity } from "../score/index.ts";
import { environmentNodesContradict } from "./contradiction.ts";
import type { EnvironmentNodeEvidence } from "./node-evidence.ts";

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
  const earlier = new EnvironmentNodeCandidateIndex(rules, previous.map((node) => node.prepared));
  const later = new EnvironmentNodeCandidateIndex(rules, current.map((node) => node.prepared));
  current.forEach((node, position) => {
    if (pairs.has(node)) return;
    const untaken = (at: number) => {
      const candidate = previous[at] as P;
      return !taken.has(candidate) && !(acrossKeys && candidate.key === node.key) && !environmentNodesContradict(node, candidate);
    };
    const forward = matchIndexedEnvironmentNode(rules, node.prepared, earlier, untaken, { allRivals: false });
    const partner = forward.status === "matched" ? previous[forward.index] : undefined;
    if (!partner) return;
    const unpaired = (at: number) => {
      const candidate = current[at] as C;
      return !pairs.has(candidate) && !(acrossKeys && candidate.key === partner.key) && !environmentNodesContradict(partner, candidate);
    };
    const backward = matchIndexedEnvironmentNode(rules, partner.prepared, later, unpaired, { allRivals: false });
    if (backward.status === "matched" && backward.index === position) pair(pairs, taken, node, partner);
  });
}

/**
 * The true ties left in one key, in occurrence order: each current node takes
 * the first previous node left that the scorer does not reject (see
 * `pairEnvironmentNodes`). With `sameNodeAt` above 0, a node with no evidence
 * beyond the key ties only another such node (any score against nothing is 0),
 * and one with evidence only a node that could score `sameNodeAt` against it,
 * which the candidate index finds without reading the rest. At or below 0, a
 * score of nothing already clears the bar, so the nodes left are read in order.
 * Nodes of one twin class read alike in every weighted attribute and share
 * their key, so a contradiction holds for all of them or none; a node with no
 * evidence beyond the key has nothing that could contradict.
 */
function pairTies<C extends EnvironmentNodeKeyed, P extends EnvironmentNodeKeyed>(rules: EnvironmentNodeRules, current: readonly C[], previous: readonly P[], pairs: Map<C, P>, taken: Set<P>): void {
  if (!current.length || !previous.length) return;
  const sameNodeAt = rules.identity.sameNodeAt ?? ENVIRONMENT_NODE_IDENTITY_DEFAULTS.sameNodeAt;
  const tie = (node: C, partner: P) =>
    !environmentNodesContradict(node, partner) && holds(rules, sameNodeAt, node.prepared, partner.prepared) && holds(rules, sameNodeAt, partner.prepared, node.prepared);
  if (sameNodeAt <= 0) {
    for (const node of current) {
      const partner = previous.find((candidate) => !taken.has(candidate) && tie(node, candidate));
      if (partner) pair(pairs, taken, node, partner);
    }
    return;
  }
  const bare = previous.filter((node) => !hasEvidence(rules, node.prepared));
  const evident = previous.filter((node) => hasEvidence(rules, node.prepared));
  const index = new EnvironmentNodeCandidateIndex(rules, evident.map((node) => node.prepared));
  let bareAt = 0;
  // Candidates with one identity come as one entry; each keeps the first of its members still untaken.
  const twinAt = new Map<readonly number[], number>();
  const firstUntaken = (positions: readonly number[]): number | undefined => {
    let at = twinAt.get(positions) ?? 0;
    while (at < positions.length && taken.has(evident[positions[at] as number] as P)) at += 1;
    twinAt.set(positions, at);
    return positions[at];
  };
  for (const node of current) {
    if (!hasEvidence(rules, node.prepared)) {
      while (bareAt < bare.length && taken.has(bare[bareAt] as P)) bareAt += 1;
      const partner = bare[bareAt];
      if (partner) pair(pairs, taken, node, partner);
      continue;
    }
    let first: number | undefined;
    for (const { positions } of index.reachable(node.prepared, sameNodeAt)) {
      const at = firstUntaken(positions);
      if (at === undefined || (first !== undefined && at >= first)) continue;
      if (tie(node, evident[at] as P)) first = at;
    }
    if (first !== undefined) pair(pairs, taken, node, evident[first] as P);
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
