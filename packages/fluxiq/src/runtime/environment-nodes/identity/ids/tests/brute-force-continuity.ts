import type { EnvironmentNodeAttributes } from "@fluxiq/contracts/environment-nodes";
import { matchPreparedEnvironmentNode } from "../../match/index.ts";
import type { EnvironmentNodeRules } from "../../rules/index.ts";
import type { EnvironmentNodeKeyed } from "../continuity.ts";

/**
 * `pairEnvironmentNodes` as its rule states it, scoring every candidate in full
 * with `matchPreparedEnvironmentNode` (each over the saved side's whole weight):
 * the reference the indexed continuity is held to. Kept as test support only;
 * it is quadratic by design.
 */
export function bruteForcePairEnvironmentNodes<C extends EnvironmentNodeKeyed, P extends EnvironmentNodeKeyed>(rules: EnvironmentNodeRules, current: readonly C[], previous: readonly P[]): Map<C, P> {
  const pairs = new Map<C, P>();
  const taken = new Set<P>();
  const earlierByKey = groupByKey(previous);
  const withinKey = beyondKey(rules);
  for (const [key, group] of groupByKey(current)) {
    const earlier = earlierByKey.get(key);
    if (!earlier) continue;
    const [only] = group;
    const [onlyEarlier] = earlier;
    if (group.length === 1 && earlier.length === 1 && only && onlyEarlier) {
      pairs.set(only, onlyEarlier);
      taken.add(onlyEarlier);
      continue;
    }
    pairByEveryScore(withinKey, group, earlier, pairs, taken);
    const restPrevious = earlier.filter((node) => !taken.has(node));
    group.filter((node) => !pairs.has(node)).forEach((node, index) => {
      const partner = restPrevious[index];
      if (!partner) return;
      pairs.set(node, partner);
      taken.add(partner);
    });
  }
  pairByEveryScore(rules, current.filter((node) => !pairs.has(node)), previous.filter((node) => !taken.has(node)), pairs, taken);
  return pairs;
}

function pairByEveryScore<C extends EnvironmentNodeKeyed, P extends EnvironmentNodeKeyed>(rules: EnvironmentNodeRules, current: readonly C[], previous: readonly P[], pairs: Map<C, P>, taken: Set<P>): void {
  for (const node of current) {
    if (pairs.has(node)) continue;
    const open = previous.filter((candidate) => !taken.has(candidate));
    const forward = matchPreparedEnvironmentNode(rules, node.prepared, open.map((candidate) => candidate.prepared));
    const partner = forward.status === "matched" ? open[forward.index] : undefined;
    if (!partner) continue;
    const unpaired = current.filter((candidate) => !pairs.has(candidate));
    const backward = matchPreparedEnvironmentNode(rules, partner.prepared, unpaired.map((candidate) => candidate.prepared));
    if (backward.status === "matched" && unpaired[backward.index] === node) {
      pairs.set(node, partner);
      taken.add(partner);
    }
  }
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
