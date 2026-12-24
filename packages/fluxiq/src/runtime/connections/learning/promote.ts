import {
  computeKnowledgePackDigest,
  serializeCanonicalJson,
  transitionRuleSchema,
  type EvidenceGrade,
  type KnowledgeFact,
  type KnowledgePack,
  type TransitionRule
} from "@fluxiq/contracts/connections";
import type { Environment } from "@fluxiq/contracts/environment-nodes";
import {
  evaluateConditionClauses,
  runStratifiedInference,
  type UnificationContext
} from "../inference/index.ts";
import {
  compareCodeUnits,
  compileKnowledgeBase,
  getEvidenceGradeRank,
  getLayerRank,
  verifyKnowledgeBase
} from "../knowledge-base/index.ts";
import { classifyExecutionOutcome } from "./fault-classifier.ts";
import {
  checkSingleExpectation,
  doesBindingMatchRecordedInvocation,
  prepareVerificationChecks
} from "./replay-check.ts";
import type {
  EvaluateAndPromoteRuleInput,
  PromotionContradiction,
  PromotionDecision
} from "./types.ts";

const CORROBORATED_SUPPORT_QUORUM = 2;
const VALIDATED_SUPPORT_QUORUM = 2;
const VALIDATED_REPLAY_QUORUM = 1;
const PROMOTED_SUPPORT_QUORUM = 3;
const PROMOTED_CONTEXT_QUORUM = 2;
const PROMOTED_REPLAY_QUORUM = 1;

function buildCandidatePack(
  candidate: TransitionRule,
  environment: Environment,
  packId: string | undefined
): KnowledgePack {
  const payload = {
    schemaVersion: "1.0.0",
    id: packId ?? `learning.candidate.${candidate.id}`,
    version: "0.0.1",
    name: `Candidate Pack for ${candidate.id}`,
    layer: candidate.layer,
    environmentId: environment.id,
    facts: [],
    lexicon: [],
    rules: [candidate]
  } satisfies Omit<KnowledgePack, "digest">;

  return {
    ...payload,
    digest: computeKnowledgePackDigest(payload)
  };
}

function computePromotedGrade(
  currentGrade: EvidenceGrade,
  totalSupport: number,
  distinctContexts: number,
  matchedTransitions: number
): EvidenceGrade {
  let targetGrade: EvidenceGrade = "hypothesis";

  if (
    totalSupport >= PROMOTED_SUPPORT_QUORUM &&
    distinctContexts >= PROMOTED_CONTEXT_QUORUM &&
    matchedTransitions >= PROMOTED_REPLAY_QUORUM
  ) {
    targetGrade = "promoted";
  } else if (
    totalSupport >= VALIDATED_SUPPORT_QUORUM &&
    matchedTransitions >= VALIDATED_REPLAY_QUORUM
  ) {
    targetGrade = "validated";
  } else if (totalSupport >= CORROBORATED_SUPPORT_QUORUM) {
    targetGrade = "corroborated";
  }

  if (
    currentGrade !== "needs_refinement" &&
    getEvidenceGradeRank(currentGrade) > getEvidenceGradeRank(targetGrade)
  ) {
    return currentGrade;
  }

  return targetGrade;
}

/**
 * Evaluates a candidate `TransitionRule` through the Static Knowledge Verifier AND offline
 * replay against all held-out `verificationRecordings`:
 * 1. Rejects immediately if `verifyKnowledgeBase` reports any error.
 * 2. Replays the candidate against every recorded transition, rejecting on any contradiction.
 * 3. Deterministically advances `evidenceGrade` (`hypothesis` -> `corroborated` -> `validated` -> `promoted`).
 */
export function evaluateAndPromoteRule(input: EvaluateAndPromoteRuleInput): PromotionDecision {
  const { candidate, basePacks, environment, verificationRecordings } = input;
  const previousGrade = candidate.evidenceGrade;

  const candidatePack = buildCandidatePack(candidate, environment, input.candidatePackId);
  const staticVerification = verifyKnowledgeBase(
    [...basePacks, candidatePack],
    environment,
    input.rejectShadowedRules !== undefined
      ? { rejectShadowedRules: input.rejectShadowedRules }
      : undefined
  );

  if (!staticVerification.ok) {
    const errorReasons = staticVerification.issues
      .filter((issue) => issue.severity === "error")
      .map((issue) => `Static verifier rejected candidate (${issue.code}): ${issue.message}`);
    return {
      accepted: false,
      previousGrade,
      nextGrade: previousGrade,
      staticVerification,
      recordingsChecked: 0,
      matchedTransitions: 0,
      contradictions: [],
      reasons: errorReasons
    };
  }

  if (previousGrade === "refuted") {
    return {
      accepted: false,
      previousGrade,
      nextGrade: "refuted",
      staticVerification,
      recordingsChecked: 0,
      matchedTransitions: 0,
      contradictions: [],
      reasons: ["Refuted rules cannot be promoted without re-induction."]
    };
  }

  const orderedBasePacks = [...basePacks].sort(
    (left, right) => getLayerRank(left.layer) - getLayerRank(right.layer)
  );
  const compiledKb = compileKnowledgeBase(orderedBasePacks, environment);
  const preparedChecks = prepareVerificationChecks(verificationRecordings, compiledKb, environment);

  const contradictions: PromotionContradiction[] = [];
  const matchedSampleIds = new Set<string>();
  const matchedContextKeys = new Set<string>();
  let matchedTransitions = 0;

  for (const check of preparedChecks) {
    const { recordingId, sample, workingMemory } = check;
    const outcomeClass = classifyExecutionOutcome(sample);
    if (outcomeClass === "environment_fault" || sample.action !== candidate.do.action) {
      continue;
    }

    const extraFacts: KnowledgeFact[] = (sample.beforeFacts ?? []).map((atom, index) => ({
      id: `sample_fact:${sample.sampleId}:${String(index)}`,
      predicate: atom.predicate,
      args: [...atom.args],
      layer: "l3_task",
      evidenceGrade: "observed_fact"
    }));

    const inferenceState = runStratifiedInference({
      kb: compiledKb,
      workingMemory,
      ...(extraFacts.length > 0 ? { extraFacts } : {}),
      ...(sample.inputBindings !== undefined ? { inputBindings: sample.inputBindings } : {})
    });

    const unificationContext: UnificationContext = {
      kb: compiledKb,
      workingMemory,
      derivedFacts: inferenceState.derivedFacts,
      derivedFactsByPredicate: inferenceState.derivedFactsByPredicate,
      extraFacts: inferenceState.extraFacts,
      inputBindings: inferenceState.inputBindings
    };

    const evaluation = evaluateConditionClauses(candidate.when, unificationContext);
    if (evaluation.truth !== "true" || evaluation.matches.length === 0) {
      continue;
    }

    const invokedMatches = evaluation.matches.filter((match) =>
      doesBindingMatchRecordedInvocation(candidate, sample, match.bindings)
    );
    if (invokedMatches.length === 0) {
      continue;
    }

    if (outcomeClass === "logical_counterexample") {
      contradictions.push({
        recordingId,
        sampleId: sample.sampleId,
        reason: `Candidate rule "${candidate.id}" fired on recorded logical counterexample "${sample.sampleId}" in recording "${recordingId}".`,
        expectedSummary:
          candidate.expect.length > 0
            ? candidate.expect.map((exp) => exp.kind).join(", ")
            : "matched transition",
        observedSummary: `outcome=unexpected, contextChanged=${serializeCanonicalJson(sample.stateDiff.contextChanged)}`
      });
      continue;
    }

    let anyMatchSatisfied = false;
    let firstFailure: { readonly expected: string; readonly observed: string } | undefined;

    for (const match of invokedMatches) {
      let allExpectationsHold = true;
      for (const expectation of candidate.expect) {
        const result = checkSingleExpectation(expectation, sample, match.bindings);
        if (!result.ok) {
          allExpectationsHold = false;
          if (firstFailure === undefined) {
            firstFailure = { expected: result.expected, observed: result.observed };
          }
          break;
        }
      }
      if (allExpectationsHold) {
        anyMatchSatisfied = true;
        break;
      }
    }

    if (anyMatchSatisfied) {
      matchedTransitions += 1;
      matchedSampleIds.add(sample.sampleId);
      matchedContextKeys.add(sample.contextKey);
    } else {
      contradictions.push({
        recordingId,
        sampleId: sample.sampleId,
        reason: `Candidate rule "${candidate.id}" fired on recording "${recordingId}" (${sample.sampleId}) but its expectations contradicted the recorded StateDiff.`,
        expectedSummary: firstFailure?.expected ?? "expected transition outcome",
        observedSummary: firstFailure?.observed ?? "mismatching transition diff"
      });
    }
  }

  if (contradictions.length > 0) {
    const nextGrade: EvidenceGrade =
      getEvidenceGradeRank(previousGrade) > getEvidenceGradeRank("needs_refinement")
        ? "needs_refinement"
        : previousGrade;
    return {
      accepted: false,
      previousGrade,
      nextGrade,
      staticVerification,
      recordingsChecked: verificationRecordings.length,
      matchedTransitions,
      contradictions,
      reasons: contradictions.map((entry) => entry.reason)
    };
  }

  const mergedSupportIds = [
    ...new Set([...candidate.provenance.supportIds, ...matchedSampleIds])
  ].sort(compareCodeUnits);
  const effectiveSupport = Math.max(candidate.provenance.supportCount, mergedSupportIds.length);
  const effectiveContexts = Math.max(
    candidate.provenance.distinctContextCount,
    matchedContextKeys.size
  );

  const nextGrade = computePromotedGrade(
    previousGrade,
    effectiveSupport,
    effectiveContexts,
    matchedTransitions
  );

  const updatedAtMs =
    input.nowMs ?? candidate.provenance.updatedAtMs ?? candidate.provenance.recencyMs;
  const promotedRule = transitionRuleSchema.parse({
    ...candidate,
    evidenceGrade: nextGrade,
    provenance: {
      ...candidate.provenance,
      supportCount: effectiveSupport,
      distinctContextCount: effectiveContexts,
      supportIds: mergedSupportIds,
      updatedAtMs
    }
  });

  return {
    accepted: true,
    previousGrade,
    nextGrade,
    promotedRule,
    staticVerification,
    recordingsChecked: verificationRecordings.length,
    matchedTransitions,
    contradictions: [],
    reasons: [
      `Static Knowledge Verifier passed with 0 errors.`,
      `Offline verification checked ${String(verificationRecordings.length)} recording(s): ${String(matchedTransitions)} matched transition(s), 0 contradictions.`,
      `Deterministic grade decision: ${previousGrade} -> ${nextGrade} (support=${String(effectiveSupport)}, distinctContexts=${String(effectiveContexts)}, heldOutMatches=${String(matchedTransitions)}).`
    ]
  };
}
