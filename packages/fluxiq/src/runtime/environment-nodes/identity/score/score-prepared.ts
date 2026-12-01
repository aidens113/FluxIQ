import type { EnvironmentNodeCompare } from "@fluxiq/contracts/environment-nodes";
import { comparePreparedEnvironmentNodeAttributes } from "../../../target-matching/attribute-comparison/index.ts";
import { environmentNodeWeightedAttributes, type EnvironmentNodeRules } from "../rules/index.ts";
import type { PreparedEnvironmentNodeIdentity } from "./prepared-identity.ts";

/**
 * What one weighted attribute the saved side carries added to a score.
 * `similarity` is `null` when the candidate has nothing comparable (absent,
 * secret, or a value of another comparison kind); such an attribute counts as
 * similarity 0: its `score` is 0 and its weight still counts in `possibleScore`.
 */
export type EnvironmentNodeAttributeContribution = {
  attribute: string;
  compare: EnvironmentNodeCompare;
  weight: number;
  similarity: number | null;
  score: number;
};

/**
 * How well a candidate matches a saved identity. `possibleScore` is the weight
 * of the weighted attributes the saved side has, whatever the candidate has;
 * `totalScore` is the sum of weight times similarity over them, a similarity
 * of 0 for each one the candidate lacks; `normalizedScore` is the one over the
 * other, 0 when the saved side has nothing weighted. So missing evidence lowers
 * a score, and an attribute only the candidate has adds nothing. A different
 * value still counts against as its comparison kind says. `contradicted` is
 * true when an `exact` attribute names a different node; it is information,
 * not a veto.
 */
export type EnvironmentNodeScore = {
  normalizedScore: number;
  totalScore: number;
  possibleScore: number;
  contradicted: boolean;
  contributions: EnvironmentNodeAttributeContribution[];
};

/**
 * `scoreEnvironmentNode` over identities already prepared. With `detail` false
 * the contributions are not listed, which is what ranking many candidates needs;
 * every number is the same either way.
 */
export function scorePreparedEnvironmentNode(rules: EnvironmentNodeRules, saved: PreparedEnvironmentNodeIdentity, candidate: PreparedEnvironmentNodeIdentity, detail = true): EnvironmentNodeScore {
  const contributions: EnvironmentNodeAttributeContribution[] = [];
  let possible = 0;
  let total = 0;
  let contradicted = false;
  for (const { name, weight } of environmentNodeWeightedAttributes(rules.attributes)) {
    const savedValue = saved.get(name);
    if (!savedValue) continue;
    possible += weight;
    const candidateValue = candidate.get(name);
    const similarity = candidateValue ? comparePreparedEnvironmentNodeAttributes(savedValue, candidateValue) : null;
    const score = similarity === null ? 0 : round(weight * similarity);
    total += score;
    if (savedValue.compare === "exact" && similarity !== null && similarity < 0) contradicted = true;
    if (detail) contributions.push({ attribute: name, compare: savedValue.compare, weight, similarity, score });
  }
  const totalScore = round(total);
  const possibleScore = round(possible);
  const normalizedScore = possibleScore > 0 ? Math.min(1, Math.max(-1, round(totalScore / possibleScore))) : 0;
  return { normalizedScore, totalScore, possibleScore, contradicted, contributions };
}

function round(value: number): number {
  return Math.round(value * 1_000) / 1_000;
}
