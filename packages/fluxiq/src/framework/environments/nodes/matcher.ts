import type { EnvironmentNodeAttributeMap } from "@fluxiq/contracts/environment-nodes";
import { ENVIRONMENT_NODE_COMPARISON_CALIBRATION, environmentNodeWeightedAttributes, scoreEnvironmentNode, type EnvironmentNodeRules } from "../../../runtime/environment-nodes/index.ts";
import type { ElementFingerprint, ElementFingerprintCandidate, ElementFingerprintContribution, ElementFingerprintScore, ElementMatcher } from "../../../runtime/target-matching/index.ts";

const CANDIDATE_KEYS = new Set(["candidateId", "visualFrameId", "visualLayerId", "isVisibleOnViewport"]);

/**
 * Core's matcher slot for the environment, scoring with the identity engine and
 * the environment's own weights. A fingerprint is a saved identity record
 * (`{ attributes }`) or a flat attribute map; either way the score is
 * `scoreEnvironmentNode`'s, so there is one scorer. An environment's view is
 * not a state snapshot, so it offers no candidates from one.
 */
export function environmentNodeMatcher(rules: EnvironmentNodeRules): ElementMatcher {
  const weights = Object.fromEntries(environmentNodeWeightedAttributes(rules.attributes).map(({ name, weight }) => [name, weight]));
  const score = (fingerprint: ElementFingerprint, candidate: ElementFingerprintCandidate): ElementFingerprintScore => {
    const result = scoreEnvironmentNode(rules, { attributes: attributesOf(fingerprint) }, { attributes: attributesOf(candidate) });
    const positive: ElementFingerprintContribution[] = [];
    const negative: ElementFingerprintContribution[] = [];
    const matched: string[] = [];
    const failed: string[] = [];
    for (const contribution of result.contributions) {
      if (contribution.similarity === null) continue;
      const entry: ElementFingerprintContribution = { signalPath: contribution.attribute, score: contribution.score, weight: contribution.weight, reason: contribution.compare };
      if (contribution.score >= 0) positive.push(entry);
      else negative.push(entry);
      if (contribution.similarity >= ENVIRONMENT_NODE_COMPARISON_CALIBRATION.matchedAt) matched.push(contribution.attribute);
      else if (contribution.score < 0) failed.push(contribution.attribute);
    }
    return { candidateId: candidate.candidateId, totalScore: result.totalScore, normalizedScore: result.normalizedScore, confidence: result.normalizedScore, matchedSignals: matched, failedSignals: failed, positiveContributions: positive, negativeContributions: negative, candidate };
  };
  const scoreAll = (fingerprint: ElementFingerprint, candidates: ElementFingerprintCandidate[], options?: { minimumNormalizedScore?: number }): ElementFingerprintScore[] => candidates
    .map((candidate) => score(fingerprint, candidate))
    .filter((entry) => entry.normalizedScore >= (options?.minimumNormalizedScore ?? 0))
    .sort((left, right) => right.normalizedScore - left.normalizedScore || right.totalScore - left.totalScore || left.candidateId.localeCompare(right.candidateId));
  return {
    weights,
    scoreCandidate: (fingerprint, candidate) => score(fingerprint, candidate),
    scoreCandidates: (fingerprint, candidates, options) => scoreAll(fingerprint, candidates, options),
    bestCandidate: (fingerprint, candidates, options) => scoreAll(fingerprint, candidates, options)[0] ?? null,
    candidatesFromStateSnapshot: () => []
  };
}

function attributesOf(value: ElementFingerprint): EnvironmentNodeAttributeMap {
  const nested = value.attributes;
  if (typeof nested === "object" && nested !== null && !Array.isArray(nested)) return nested as EnvironmentNodeAttributeMap;
  return Object.fromEntries(Object.entries(value).filter(([key, item]) => !CANDIDATE_KEYS.has(key) && item !== undefined && item !== null)) as EnvironmentNodeAttributeMap;
}
