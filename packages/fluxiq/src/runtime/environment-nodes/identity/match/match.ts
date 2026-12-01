import type { EnvironmentNodeIdentitySource } from "../record/index.ts";
import type { EnvironmentNodeRules } from "../rules/index.ts";
import { prepareEnvironmentNodeIdentity, type EnvironmentNodeScore } from "../score/index.ts";
import { matchPreparedEnvironmentNode } from "./prepared.ts";

/** The one candidate that is the saved node, several it cannot tell apart, or none good enough. */
export type EnvironmentNodeMatch<N extends EnvironmentNodeIdentitySource> =
  | { status: "matched"; node: N; score: EnvironmentNodeScore }
  | { status: "ambiguous"; nodes: N[]; scores: EnvironmentNodeScore[] }
  | { status: "none"; best?: { node: N; score: EnvironmentNodeScore } };

/**
 * Finds the saved node among the candidates. The best must reach `sameNodeAt`
 * and lead every other candidate by at least `ambiguousWithin`; otherwise the
 * answer is a refusal, never a guess. Each candidate is scored over every
 * weighted attribute the saved side has, so evidence it lacks lowers its score.
 * A candidate sharing no weighted attribute with the saved side is not
 * considered, so a saved identity with nothing weighted matches nothing.
 */
export function matchEnvironmentNode<N extends EnvironmentNodeIdentitySource>(rules: EnvironmentNodeRules, saved: EnvironmentNodeIdentitySource, candidates: readonly N[]): EnvironmentNodeMatch<N> {
  const result = matchPreparedEnvironmentNode(rules, prepareEnvironmentNodeIdentity(rules, saved), candidates.map((candidate) => prepareEnvironmentNodeIdentity(rules, candidate)));
  const nodeAt = (index: number): N => candidates[index] as N;
  switch (result.status) {
    case "matched":
      return { status: "matched", node: nodeAt(result.index), score: result.score };
    case "ambiguous":
      return { status: "ambiguous", nodes: result.indexes.map(nodeAt), scores: result.scores };
    default:
      return result.best ? { status: "none", best: { node: nodeAt(result.best.index), score: result.best.score } } : { status: "none" };
  }
}
