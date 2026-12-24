import {
  serializeCanonicalJson,
  transitionRuleSchema,
  type ConditionClause,
  type FactAtom,
  type FactTerm,
  type TransitionRule,
  type TruthValue
} from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import { isAttributeExposedToReasoner } from "@fluxiq/contracts/environment-nodes";
import type { Environment } from "@fluxiq/contracts/environment-nodes";
import { compareCodeUnits, isSecretAttributeName } from "../knowledge-base/index.ts";
import { classifyExecutionOutcome, recordExecutionSampleOutcome } from "./fault-classifier.ts";
import type {
  CounterexampleRecord,
  DetourTriggerHypothesis,
  ObservedTransitionSample,
  SpecializeRuleFromCounterexampleInput,
  SpecializeRuleResult
} from "./types.ts";

type LiteralPrimitive = string | number | boolean | null;

const TARGET_VAR_TERM: FactTerm = Object.freeze({
  kind: "variable",
  name: "$target",
  valueType: "nodeId"
});

const LOW_SIGNAL_PREDICATES = new Set<string>([
  "node_present",
  "sibling_of",
  "text_tokens",
  "child_of",
  "offers_action"
]);

function isJsonPrimitive(value: JsonValue | undefined): value is LiteralPrimitive {
  return (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  );
}

function isSafeAtom(atom: FactAtom, environment: Environment | undefined): boolean {
  if (atom.predicate === "node_attr" || atom.predicate === "attr_changed") {
    const attrArg = atom.args[1];
    if (attrArg?.kind !== "literal" || typeof attrArg.value !== "string") return false;
    if (isSecretAttributeName(attrArg.value)) return false;
    if (environment !== undefined) {
      const decl = environment.attributes[attrArg.value];
      if (decl === undefined || !isAttributeExposedToReasoner(decl)) return false;
    }
  } else if (atom.predicate === "offers_action") {
    const actionArg = atom.args[1];
    if (actionArg?.kind !== "literal" || typeof actionArg.value !== "string") return false;
    if (environment !== undefined && !Object.hasOwn(environment.actions, actionArg.value)) {
      return false;
    }
  }
  return true;
}

function normalizeAtomForSample(
  atom: FactAtom,
  targetNodeId: string | undefined
): FactAtom | undefined {
  const normalizedArgs: FactTerm[] = [];
  for (const arg of atom.args) {
    if (arg.kind === "nodeId") {
      if (targetNodeId !== undefined && arg.nodeId === targetNodeId) {
        normalizedArgs.push(TARGET_VAR_TERM);
      } else {
        // Drop sample-specific non-target nodeIds so specialized guards remain portable across views.
        return undefined;
      }
    } else {
      normalizedArgs.push(arg);
    }
  }
  return {
    predicate: atom.predicate,
    args: normalizedArgs
  };
}

function extractNormalizedTruthMap(
  sample: ObservedTransitionSample,
  environment: Environment | undefined
): Map<string, { readonly atom: FactAtom; readonly truth: TruthValue }> {
  const result = new Map<string, { readonly atom: FactAtom; readonly truth: TruthValue }>();

  for (const obs of sample.beforeObservations) {
    const rawAtom: FactAtom = { predicate: obs.predicate, args: [...obs.args] };
    const normalized = normalizeAtomForSample(rawAtom, sample.targetNodeId);
    if (normalized === undefined) continue;
    if (!isSafeAtom(normalized, environment)) continue;
    const key = serializeCanonicalJson(normalized);
    const existing = result.get(key);
    // Keep explicit false precedence matching K3 bucket semantics.
    if (existing === undefined || obs.truth === "false") {
      result.set(key, { atom: normalized, truth: obs.truth });
    }
  }

  for (const fact of sample.beforeFacts ?? []) {
    const normalized = normalizeAtomForSample(fact, sample.targetNodeId);
    if (normalized === undefined) continue;
    if (!isSafeAtom(normalized, environment)) continue;
    const key = serializeCanonicalJson(normalized);
    if (!result.has(key)) {
      result.set(key, { atom: normalized, truth: "true" });
    }
  }

  if (sample.targetNodeId !== undefined && sample.targetAttributes !== undefined) {
    for (const attrName of Object.keys(sample.targetAttributes).sort(compareCodeUnits)) {
      const value = sample.targetAttributes[attrName];
      if (!isJsonPrimitive(value)) continue;
      const atom: FactAtom = {
        predicate: "node_attr",
        args: [TARGET_VAR_TERM, { kind: "literal", value: attrName }, { kind: "literal", value }]
      };
      if (!isSafeAtom(atom, environment)) continue;
      const key = serializeCanonicalJson(atom);
      if (!result.has(key)) {
        result.set(key, { atom, truth: "true" });
      }
    }
  }

  return result;
}

type RankedGuardCandidate = {
  readonly clause: ConditionClause;
  readonly predicateTier: number;
  readonly strategyRank: number;
  readonly canonicalKey: string;
};

function getPredicateTier(atom: FactAtom): number {
  if (LOW_SIGNAL_PREDICATES.has(atom.predicate)) return 4;
  if (atom.predicate === "view_context") return 2;
  if (atom.predicate === "node_attr" || atom.predicate === "phrase_concept") return 1;
  return 0;
}

function clauseSignature(clause: ConditionClause): string {
  return serializeCanonicalJson({
    atom: clause.atom,
    expectedTruth: clause.expectedTruth ?? "true"
  });
}

function findDistinguishingGuardCandidates(
  rule: TransitionRule,
  positiveSamples: readonly ObservedTransitionSample[],
  counterexample: ObservedTransitionSample,
  environment: Environment | undefined
): RankedGuardCandidate[] {
  const existingClauseKeys = new Set(rule.when.map(clauseSignature));
  const positiveMaps = positiveSamples.map((sample) =>
    extractNormalizedTruthMap(sample, environment)
  );
  const counterexampleMap = extractNormalizedTruthMap(counterexample, environment);

  const candidates: RankedGuardCandidate[] = [];
  const seenCandidateKeys = new Set<string>();

  function pushCandidate(clause: ConditionClause, strategyRank: number): void {
    const canonicalKey = clauseSignature(clause);
    if (existingClauseKeys.has(canonicalKey) || seenCandidateKeys.has(canonicalKey)) {
      return;
    }
    seenCandidateKeys.add(canonicalKey);
    candidates.push({
      clause,
      predicateTier: getPredicateTier(clause.atom),
      strategyRank,
      canonicalKey
    });
  }

  // Strategy A (rank 0): Atom is "true" in EVERY positive sample, and NOT "true" in counterexample.
  const firstPositive = positiveMaps[0];
  if (firstPositive !== undefined) {
    for (const [key, entry] of firstPositive.entries()) {
      if (entry.truth !== "true") continue;
      if (!positiveMaps.every((map) => map.get(key)?.truth === "true")) continue;
      const cexEntry = counterexampleMap.get(key);
      if (cexEntry?.truth === "true") continue;

      pushCandidate({ atom: entry.atom, expectedTruth: "true" }, 0);
    }
  }

  // Strategy B (rank 1) & C (rank 2): Atom is "true" in counterexample, and NOT "true" in ANY positive sample.
  for (const [key, cexEntry] of counterexampleMap.entries()) {
    if (cexEntry.truth !== "true") continue;
    const anyPositiveTrue = positiveMaps.some((map) => map.get(key)?.truth === "true");
    if (anyPositiveTrue) continue;

    const allPositivesExplicitFalse =
      positiveMaps.length > 0 && positiveMaps.every((map) => map.get(key)?.truth === "false");
    if (allPositivesExplicitFalse) {
      pushCandidate({ atom: cexEntry.atom, expectedTruth: "false" }, 1);
    } else {
      // Under open-world K3 semantics, expectedTruth: "unknown" requires the predicate not to be asserted true.
      pushCandidate({ atom: cexEntry.atom, expectedTruth: "unknown" }, 2);
    }
  }

  candidates.sort((left, right) => {
    if (left.predicateTier !== right.predicateTier) {
      return left.predicateTier - right.predicateTier;
    }
    if (left.strategyRank !== right.strategyRank) {
      return left.strategyRank - right.strategyRank;
    }
    return compareCodeUnits(left.canonicalKey, right.canonicalKey);
  });

  return candidates;
}

function buildDetourTriggerCondition(addedGuard: ConditionClause): ConditionClause {
  const guardTruth = addedGuard.expectedTruth ?? "true";
  if (guardTruth === "true") {
    return {
      atom: addedGuard.atom,
      expectedTruth: "unknown"
    };
  }
  return {
    atom: addedGuard.atom,
    expectedTruth: "true"
  };
}

function extractNovelAfterPredicates(
  counterexample: ObservedTransitionSample,
  environment: Environment | undefined
): FactAtom[] {
  const beforeKeys = new Set<string>();
  for (const obs of counterexample.beforeObservations) {
    if (obs.truth !== "true") continue;
    if (obs.args.some((arg) => arg.kind === "nodeId")) continue;
    beforeKeys.add(serializeCanonicalJson({ predicate: obs.predicate, args: obs.args }));
  }

  const novelByKey = new Map<string, FactAtom>();
  for (const obs of counterexample.afterObservations) {
    if (obs.truth !== "true") continue;
    if (obs.args.some((arg) => arg.kind === "nodeId")) continue;
    const atom: FactAtom = { predicate: obs.predicate, args: [...obs.args] };
    if (!isSafeAtom(atom, environment)) continue;
    const key = serializeCanonicalJson(atom);
    if (!beforeKeys.has(key)) {
      novelByKey.set(key, atom);
    }
  }

  return [...novelByKey.entries()]
    .sort((left, right) => compareCodeUnits(left[0], right[0]))
    .map(([, atom]) => atom);
}

function maybeExtractDetourHypothesis(
  rule: TransitionRule,
  counterexample: ObservedTransitionSample,
  addedGuard: ConditionClause,
  environment: Environment | undefined
): DetourTriggerHypothesis | undefined {
  const observedAfterContext: Record<string, JsonValue> = {};
  for (const change of counterexample.stateDiff.contextChanged) {
    if (change.nextValue !== undefined) {
      observedAfterContext[change.field] = change.nextValue;
    }
  }
  const novelAfterPredicates = extractNovelAfterPredicates(counterexample, environment);

  if (Object.keys(observedAfterContext).length === 0 && novelAfterPredicates.length === 0) {
    return undefined;
  }

  const triggerCondition = buildDetourTriggerCondition(addedGuard);
  const contextSummary = Object.entries(observedAfterContext)
    .sort(([a], [b]) => compareCodeUnits(a, b))
    .map(([field, value]) => `${field}=${serializeCanonicalJson(value)}`)
    .join(", ");

  return {
    hypothesisId: `detour:${rule.id}:${counterexample.sampleId}`,
    triggerCondition,
    observedAfterContext,
    observedAfterPredicates: novelAfterPredicates,
    sourceRuleId: rule.id,
    counterexampleSampleId: counterexample.sampleId,
    reason:
      contextSummary.length > 0
        ? `Counterexample "${counterexample.sampleId}" detoured to context (${contextSummary}) when guard "${addedGuard.atom.predicate}" did not hold.`
        : `Counterexample "${counterexample.sampleId}" produced unexpected post-state predicate(s) when guard "${addedGuard.atom.predicate}" did not hold.`
  };
}

/**
 * Specializes a `TransitionRule` by comparing `beforeObservations` of `positiveSamples`
 * against a `logical_counterexample` to synthesize a minimal distinguishing `when` guard
 * instead of blindly refuting the rule. Transient `environment_fault` samples increment
 * `environmentFaultCount` without modifying guards or refuting the rule.
 */
export function specializeRuleFromCounterexample(
  input: SpecializeRuleFromCounterexampleInput
): SpecializeRuleResult {
  const { rule, positiveSamples, counterexample, environment } = input;
  const classification = classifyExecutionOutcome(counterexample);
  const recordedAtMs = input.nowMs ?? counterexample.observedAtMs ?? rule.provenance.updatedAtMs ?? 0;

  if (classification === "environment_fault") {
    const faultOutcome = recordExecutionSampleOutcome(rule, counterexample, {
      ...(input.counterexampleId !== undefined ? { counterexampleId: input.counterexampleId } : {}),
      nowMs: recordedAtMs
    });
    const fallbackRecord: CounterexampleRecord = faultOutcome.counterexample ?? {
      counterexampleId: input.counterexampleId ?? `fault:${rule.id}:${counterexample.sampleId}`,
      ruleId: rule.id,
      sampleId: counterexample.sampleId,
      contextKey: counterexample.contextKey,
      classification: "environment_fault",
      action: counterexample.action,
      ...(counterexample.targetNodeId !== undefined
        ? { targetNodeId: counterexample.targetNodeId }
        : {}),
      reason: "Transient environment fault does not trigger guard specialization.",
      beforeObservations: [...counterexample.beforeObservations],
      afterObservations: [...counterexample.afterObservations],
      stateDiff: counterexample.stateDiff,
      recordedAtMs,
      ...(counterexample.errorKind !== undefined ? { errorKind: counterexample.errorKind } : {})
    };
    return {
      ok: false,
      rule: faultOutcome.rule,
      addedGuards: [],
      counterexampleRecord: fallbackRecord,
      reasons: [
        `Sample "${counterexample.sampleId}" was classified as an environment_fault (${counterexample.errorKind ?? counterexample.outcome}); incremented environmentFaultCount without altering rule guards or refuting.`
      ]
    };
  }

  if (classification === "positive") {
    const record: CounterexampleRecord = {
      counterexampleId: input.counterexampleId ?? `noop:${rule.id}:${counterexample.sampleId}`,
      ruleId: rule.id,
      sampleId: counterexample.sampleId,
      contextKey: counterexample.contextKey,
      classification: "logical_counterexample",
      action: counterexample.action,
      ...(counterexample.targetNodeId !== undefined
        ? { targetNodeId: counterexample.targetNodeId }
        : {}),
      reason: "Positive sample cannot be used as a counterexample for specialization.",
      beforeObservations: [...counterexample.beforeObservations],
      afterObservations: [...counterexample.afterObservations],
      stateDiff: counterexample.stateDiff,
      recordedAtMs
    };
    return {
      ok: false,
      rule,
      addedGuards: [],
      counterexampleRecord: record,
      reasons: [
        `Sample "${counterexample.sampleId}" is a positive execution; no counterexample specialization required.`
      ]
    };
  }

  const counterexampleId = input.counterexampleId ?? `cex:${rule.id}:${counterexample.sampleId}`;
  const candidates = findDistinguishingGuardCandidates(
    rule,
    positiveSamples,
    counterexample,
    environment
  );

  const existingCexIds = new Set(rule.provenance.logicalCounterexampleIds);
  const isNewCex = !existingCexIds.has(counterexample.sampleId);
  existingCexIds.add(counterexample.sampleId);
  const logicalCounterexampleIds = [...existingCexIds].sort(compareCodeUnits);

  const bestCandidate = candidates[0];
  if (bestCandidate === undefined) {
    const unspecializedRule = transitionRuleSchema.parse({
      ...rule,
      evidenceGrade: "needs_refinement",
      provenance: {
        ...rule.provenance,
        logicalCounterexampleCount: isNewCex
          ? rule.provenance.logicalCounterexampleCount + 1
          : rule.provenance.logicalCounterexampleCount,
        logicalCounterexampleIds,
        updatedAtMs: recordedAtMs
      }
    });

    const record: CounterexampleRecord = {
      counterexampleId,
      ruleId: rule.id,
      sampleId: counterexample.sampleId,
      contextKey: counterexample.contextKey,
      classification: "logical_counterexample",
      action: counterexample.action,
      ...(counterexample.targetNodeId !== undefined
        ? { targetNodeId: counterexample.targetNodeId }
        : {}),
      reason:
        "No safe distinguishing pre-state predicate separated positive samples from the logical counterexample; marked needs_refinement.",
      beforeObservations: [...counterexample.beforeObservations],
      afterObservations: [...counterexample.afterObservations],
      stateDiff: counterexample.stateDiff,
      recordedAtMs,
      ...(counterexample.errorKind !== undefined ? { errorKind: counterexample.errorKind } : {})
    };

    return {
      ok: false,
      rule: unspecializedRule,
      addedGuards: [],
      counterexampleRecord: record,
      reasons: [record.reason]
    };
  }

  const addedGuard = bestCandidate.clause;
  const nextWhen: ConditionClause[] = [...rule.when, addedGuard];

  const specializedRule = transitionRuleSchema.parse({
    ...rule,
    id: input.specializedRuleId ?? rule.id,
    evidenceGrade: "hypothesis",
    when: nextWhen,
    provenance: {
      ...rule.provenance,
      logicalCounterexampleCount: isNewCex
        ? rule.provenance.logicalCounterexampleCount + 1
        : rule.provenance.logicalCounterexampleCount,
      logicalCounterexampleIds,
      specificity: nextWhen.length,
      updatedAtMs: recordedAtMs
    }
  });

  const detourHypothesis = maybeExtractDetourHypothesis(
    rule,
    counterexample,
    addedGuard,
    environment
  );

  const record: CounterexampleRecord = {
    counterexampleId,
    ruleId: specializedRule.id,
    sampleId: counterexample.sampleId,
    contextKey: counterexample.contextKey,
    classification: "logical_counterexample",
    action: counterexample.action,
    ...(counterexample.targetNodeId !== undefined
      ? { targetNodeId: counterexample.targetNodeId }
      : {}),
    reason: `Specialized rule "${specializedRule.id}" with guard ${addedGuard.atom.predicate}(...) expectedTruth=${addedGuard.expectedTruth ?? "true"}.`,
    beforeObservations: [...counterexample.beforeObservations],
    afterObservations: [...counterexample.afterObservations],
    stateDiff: counterexample.stateDiff,
    recordedAtMs,
    ...(counterexample.errorKind !== undefined ? { errorKind: counterexample.errorKind } : {})
  };

  const reasons = [
    `Added distinguishing guard "${addedGuard.atom.predicate}" (expectedTruth="${addedGuard.expectedTruth ?? "true"}") separating ${String(positiveSamples.length)} positive sample(s) from logical counterexample "${counterexample.sampleId}".`
  ];
  if (detourHypothesis !== undefined) {
    reasons.push(`Extracted detour-trigger hypothesis "${detourHypothesis.hypothesisId}".`);
  }

  return {
    ok: true,
    rule: specializedRule,
    addedGuards: [addedGuard],
    counterexampleRecord: record,
    ...(detourHypothesis !== undefined ? { detourHypothesis } : {}),
    reasons
  };
}
