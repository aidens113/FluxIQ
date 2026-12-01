import type { EnvironmentNodeAttributes } from "@fluxiq/contracts/environment-nodes";
import { EnvironmentNodeCandidateIndex, matchIndexedEnvironmentNode } from "../match/index.ts";
import type { EnvironmentNodeRules } from "../rules/index.ts";
import type { PreparedEnvironmentNodeIdentity } from "../score/index.ts";

/** A node as continuity sees it: the digest of its identity key, and its weighted attributes prepared for comparison. */
export type EnvironmentNodeKeyed = { key: string; prepared: PreparedEnvironmentNodeIdentity };

/**
 * Which node of the previous view each node of the current view is, so it keeps
 * that node's id. A key held by one node in each view is the same node. Nodes
 * sharing a key are told apart by the weighted attributes their key does not
 * already fix (their `idFrom` values are the same by construction), and what
 * those cannot tell apart pairs in occurrence order. A node whose key changed is
 * scored against the previous view's unpaired nodes and is paired only on a
 * match that is unambiguous both ways at or above `sameNodeAt`.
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
    if (group.length === 1 && earlier.length === 1 && only && onlyEarlier) {
      pair(pairs, taken, only, onlyEarlier);
      continue;
    }
    withinKey ??= beyondKey(rules);
    pairByScore(withinKey, group, earlier, pairs, taken);
    const restPrevious = earlier.filter((node) => !taken.has(node));
    group.filter((node) => !pairs.has(node)).forEach((node, index) => {
      const partner = restPrevious[index];
      if (partner) pair(pairs, taken, node, partner);
    });
  }
  pairByScore(rules, current.filter((node) => !pairs.has(node)), previous.filter((node) => !taken.has(node)), pairs, taken);
  return pairs;
}

function pairByScore<C extends EnvironmentNodeKeyed, P extends EnvironmentNodeKeyed>(rules: EnvironmentNodeRules, current: readonly C[], previous: readonly P[], pairs: Map<C, P>, taken: Set<P>): void {
  if (!current.length || !previous.length) return;
  const earlier = new EnvironmentNodeCandidateIndex(rules, previous.map((node) => node.prepared));
  const later = new EnvironmentNodeCandidateIndex(rules, current.map((node) => node.prepared));
  const untaken = (position: number) => !taken.has(previous[position] as P);
  const unpaired = (position: number) => !pairs.has(current[position] as C);
  current.forEach((node, position) => {
    if (pairs.has(node)) return;
    const forward = matchIndexedEnvironmentNode(rules, node.prepared, earlier, untaken, { allRivals: false });
    const partner = forward.status === "matched" ? previous[forward.index] : undefined;
    if (!partner) return;
    const backward = matchIndexedEnvironmentNode(rules, partner.prepared, later, unpaired, { allRivals: false });
    if (backward.status === "matched" && backward.index === position) pair(pairs, taken, node, partner);
  });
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
