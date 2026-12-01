import type { EnvironmentNodeAttributes } from "@fluxiq/contracts/environment-nodes";
import { comparePreparedEnvironmentNodeAttributes } from "../../../../target-matching/attribute-comparison/index.ts";
import { ENVIRONMENT_NODE_IDENTITY_DEFAULTS } from "../../defaults.ts";
import { matchPreparedEnvironmentNode } from "../../match/index.ts";
import { environmentNodeWeightedAttributes, type EnvironmentNodeRules } from "../../rules/index.ts";
import { scorePreparedEnvironmentNode, type PreparedEnvironmentNodeIdentity } from "../../score/index.ts";
import type { EnvironmentNodeKeyed } from "../continuity.ts";

/**
 * `pairEnvironmentNodes` as its rule states it, scoring every candidate in full
 * with `matchPreparedEnvironmentNode` (each over the saved side's whole weight),
 * and reading every node left in a key, in order, for its first true tie: the
 * reference the indexed continuity is held to. Two nodes that differ in an
 * exact or unweighted `idFrom` value are dropped from each other's candidates
 * before anything is scored (`differs`, written out here on its own). Kept as
 * test support only; it is quadratic by design.
 */
export function bruteForcePairEnvironmentNodes<C extends EnvironmentNodeKeyed, P extends EnvironmentNodeKeyed>(rules: EnvironmentNodeRules, current: readonly C[], previous: readonly P[]): Map<C, P> {
  const pairs = new Map<C, P>();
  const taken = new Set<P>();
  const earlierByKey = groupByKey(previous);
  const withinKey = beyondKey(rules);
  const apart = (left: EnvironmentNodeKeyed, right: EnvironmentNodeKeyed) => differs(rules, left, right);
  for (const [key, group] of groupByKey(current)) {
    const earlier = earlierByKey.get(key);
    if (!earlier) continue;
    const [only] = group;
    const [onlyEarlier] = earlier;
    if (group.length === 1 && earlier.length === 1 && only && onlyEarlier && !apart(only, onlyEarlier)) {
      pairs.set(only, onlyEarlier);
      taken.add(onlyEarlier);
      continue;
    }
    pairByEveryScore(withinKey, group, earlier, pairs, taken, false, apart);
    const sameNodeAt = withinKey.identity.sameNodeAt ?? ENVIRONMENT_NODE_IDENTITY_DEFAULTS.sameNodeAt;
    for (const node of group) {
      if (pairs.has(node)) continue;
      const partner = earlier.find((candidate) => !taken.has(candidate) && !apart(node, candidate) && clears(withinKey, sameNodeAt, node.prepared, candidate.prepared) && clears(withinKey, sameNodeAt, candidate.prepared, node.prepared));
      if (!partner) continue;
      pairs.set(node, partner);
      taken.add(partner);
    }
  }
  pairByEveryScore(rules, current.filter((node) => !pairs.has(node)), previous.filter((node) => !taken.has(node)), pairs, taken, true, apart);
  return pairs;
}

/**
 * Whether the environment tells two nodes apart: over every weighted attribute
 * both hold, one read as `exact` on either side and the two not the same (by the
 * exact comparison when both are exact, else by their compared text, and a kind
 * with no compared text always differs); or an unweighted `idFrom` value both
 * hold that differs.
 */
function differs(rules: EnvironmentNodeRules, left: EnvironmentNodeKeyed, right: EnvironmentNodeKeyed): boolean {
  for (const { name } of environmentNodeWeightedAttributes(rules.attributes)) {
    const a = left.prepared.get(name);
    const b = right.prepared.get(name);
    if (!a || !b || (a.compare !== "exact" && b.compare !== "exact")) continue;
    if (a.compare === "exact" && b.compare === "exact") {
      if (comparePreparedEnvironmentNodeAttributes(a, b) !== 1) return true;
      continue;
    }
    const text = (value: typeof a) => (value.compare === "exact" || value.compare === "loose" || value.compare === "text" ? value.normalized : undefined);
    const textA = text(a);
    if (textA === undefined || textA !== text(b)) return true;
  }
  return left.unscored.some((value, at) => value !== "" && (right.unscored[at] ?? "") !== "" && value !== right.unscored[at]);
}

function pairByEveryScore<C extends EnvironmentNodeKeyed, P extends EnvironmentNodeKeyed>(rules: EnvironmentNodeRules, current: readonly C[], previous: readonly P[], pairs: Map<C, P>, taken: Set<P>, acrossKeys: boolean, apart: (left: EnvironmentNodeKeyed, right: EnvironmentNodeKeyed) => boolean): void {
  for (const node of current) {
    if (pairs.has(node)) continue;
    const open = previous.filter((candidate) => !taken.has(candidate) && !(acrossKeys && candidate.key === node.key) && !apart(node, candidate));
    const forward = matchPreparedEnvironmentNode(rules, node.prepared, open.map((candidate) => candidate.prepared));
    const partner = forward.status === "matched" ? open[forward.index] : undefined;
    if (!partner) continue;
    const unpaired = current.filter((candidate) => !pairs.has(candidate) && !(acrossKeys && candidate.key === partner.key) && !apart(partner, candidate));
    const backward = matchPreparedEnvironmentNode(rules, partner.prepared, unpaired.map((candidate) => candidate.prepared));
    if (backward.status === "matched" && unpaired[backward.index] === node) {
      pairs.set(node, partner);
      taken.add(partner);
    }
  }
}

/** A saved side with nothing weighted rejects nothing; any other clears the bar or rejects the pair. */
function clears(rules: EnvironmentNodeRules, sameNodeAt: number, saved: PreparedEnvironmentNodeIdentity, candidate: PreparedEnvironmentNodeIdentity): boolean {
  const score = scorePreparedEnvironmentNode(rules, saved, candidate, false);
  return score.possibleScore === 0 || score.normalizedScore >= sameNodeAt;
}

function beyondKey(rules: EnvironmentNodeRules): EnvironmentNodeRules {
  const fixed = new Set(rules.identity.idFrom);
  const attributes: EnvironmentNodeAttributes = Object.fromEntries(Object.entries(rules.attributes).filter(([name]) => !fixed.has(name)));
  return { ...rules, attributes };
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
