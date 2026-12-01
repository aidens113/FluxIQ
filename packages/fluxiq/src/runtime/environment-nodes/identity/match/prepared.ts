import { ENVIRONMENT_NODE_IDENTITY_DEFAULTS } from "../defaults.ts";
import { environmentNodeWeightedAttributes, type EnvironmentNodeRules } from "../rules/index.ts";
import { scorePreparedEnvironmentNode, type EnvironmentNodeScore, type PreparedEnvironmentNodeIdentity } from "../score/index.ts";
import { environmentNodeScoreLeads } from "./score-lead.ts";

/** Which prepared candidate is the saved node, by position in the list given, or why none is. */
export type PreparedEnvironmentNodeMatch =
  | { status: "matched"; index: number; score: EnvironmentNodeScore }
  | { status: "ambiguous"; indexes: number[]; scores: EnvironmentNodeScore[] }
  | { status: "none"; best?: { index: number; score: EnvironmentNodeScore } };

/**
 * The matching rule over prepared identities. Only a candidate sharing at least
 * one weighted attribute with the saved side (a value of the same comparison
 * kind) is in the running: one that shares none offers no evidence and is
 * neither the best nor a rival. Every candidate in the running is scored over
 * the whole of the saved side's weight, so one that lacks part of the saved
 * evidence scores lower for it. The best must reach `sameNodeAt` and lead every
 * other candidate by at least `ambiguousWithin`, or the answer is a refusal:
 * several candidates within the margin are ambiguous, and a best below the
 * threshold is none. Ties rank by total score, then by the order given.
 */
export function matchPreparedEnvironmentNode(rules: EnvironmentNodeRules, saved: PreparedEnvironmentNodeIdentity, candidates: readonly PreparedEnvironmentNodeIdentity[]): PreparedEnvironmentNodeMatch {
  const sameNodeAt = rules.identity.sameNodeAt ?? ENVIRONMENT_NODE_IDENTITY_DEFAULTS.sameNodeAt;
  const ambiguousWithin = rules.identity.ambiguousWithin ?? ENVIRONMENT_NODE_IDENTITY_DEFAULTS.ambiguousWithin;
  const running = candidates.map((candidate) => sharesEvidence(rules, saved, candidate));
  const measured = candidates.map((candidate) => scorePreparedEnvironmentNode(rules, saved, candidate, false));
  let bestIndex = -1;
  measured.forEach((score, index) => {
    if (!running[index]) return;
    const best = measured[bestIndex];
    if (!best || score.normalizedScore > best.normalizedScore || (score.normalizedScore === best.normalizedScore && score.totalScore > best.totalScore)) bestIndex = index;
  });
  const best = measured[bestIndex];
  const detailed = (index: number) => scorePreparedEnvironmentNode(rules, saved, candidates[index] ?? new Map());
  if (!best) return { status: "none" };
  if (best.normalizedScore < sameNodeAt) return { status: "none", best: { index: bestIndex, score: detailed(bestIndex) } };
  const close = measured
    .map((score, index) => ({ score, index }))
    .filter((entry) => running[entry.index] === true && !environmentNodeScoreLeads(best.normalizedScore, entry.score.normalizedScore, ambiguousWithin))
    .sort((left, right) => right.score.normalizedScore - left.score.normalizedScore || right.score.totalScore - left.score.totalScore || left.index - right.index);
  if (close.length > 1) return { status: "ambiguous", indexes: close.map((entry) => entry.index), scores: close.map((entry) => detailed(entry.index)) };
  return { status: "matched", index: bestIndex, score: detailed(bestIndex) };
}

/** Whether the candidate holds a value of the same comparison kind for at least one weighted attribute the saved side has. */
function sharesEvidence(rules: EnvironmentNodeRules, saved: PreparedEnvironmentNodeIdentity, candidate: PreparedEnvironmentNodeIdentity): boolean {
  for (const { name } of environmentNodeWeightedAttributes(rules.attributes)) {
    const savedValue = saved.get(name);
    if (savedValue && candidate.get(name)?.compare === savedValue.compare) return true;
  }
  return false;
}
