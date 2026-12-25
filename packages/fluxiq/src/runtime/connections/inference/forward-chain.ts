import type { DerivationStep, FactAtom, FactRule, TruthValue } from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import type { WorkingMemoryState } from "../working-memory/index.ts";
import { createFactIndex, fastAtomKey } from "./fact-index.ts";
import type { FactIndex } from "./fact-index.ts";
import { isGroundAtom, sortBindings, substituteAtom } from "./terms.ts";
import type {
  DerivedFact,
  InferenceState,
  StratifiedInferenceInput,
  UnificationContext
} from "./types.ts";
import { evaluateConditionClauses } from "./unify.ts";

/** Input accepted by `runStratifiedInference`, extending `StratifiedInferenceInput` with an optional K3 slice guard. */
export type StratifiedForwardChainInput = StratifiedInferenceInput & {
  /**
   * Optional K3 completeness guard from a materialized `SnapshotKnowledgeSlice`.
   * Forwarded into forward-chaining unification and retained for downstream `buildUnificationContext` calls.
   */
  readonly isAtomComplete?: (atom: FactAtom) => boolean;
};

const completenessByInferenceState = new WeakMap<InferenceState, (atom: FactAtom) => boolean>();
const factIndexByInferenceState = new WeakMap<InferenceState, FactIndex>();

/**
 * Returns an `InferenceState` associated with `isAtomComplete` so downstream callers
 * (including `evaluateGoalSatisfaction`) enforce truncated-slice K3 soundness without mutating `state`.
 */
export function attachInferenceCompleteness(
  state: InferenceState,
  isAtomComplete: (atom: FactAtom) => boolean
): InferenceState {
  if (completenessByInferenceState.get(state) === isAtomComplete) {
    return state;
  }
  const bound: InferenceState = { ...state };
  completenessByInferenceState.set(bound, isAtomComplete);
  const existingIndex = factIndexByInferenceState.get(state);
  if (existingIndex !== undefined) {
    factIndexByInferenceState.set(bound, existingIndex);
  }
  return bound;
}

function isFactRuleActive(rule: FactRule): boolean {
  if (rule.enabled === false) return false;
  if (rule.evidenceGrade === "refuted" || rule.evidenceGrade === "needs_refinement") {
    return false;
  }
  return true;
}

function averageMatchStrength(values: readonly number[]): number | undefined {
  if (values.length === 0) return undefined;
  let sum = 0;
  for (const value of values) {
    sum += value;
  }
  return sum / values.length;
}

/**
 * Runs stratified K3 forward chaining over `kb.factRulesByStratum` in ascending stratum order.
 * Maintains a single incremental hash-join `FactIndex` updated at the end of each stratum so
 * every rule reads strictly lower-stratum derived facts without copying tables per stratum.
 */
export function runStratifiedInference(input: StratifiedForwardChainInput): InferenceState {
  const { kb, workingMemory, isAtomComplete } = input;
  const extraFacts = input.extraFacts !== undefined ? Object.freeze([...input.extraFacts]) : Object.freeze([]);
  const inputBindings: Readonly<Record<string, JsonValue>> =
    input.inputBindings !== undefined ? Object.freeze({ ...input.inputBindings }) : Object.freeze({});

  const derivedFacts: DerivedFact[] = [];
  const derivedFactsByPredicate = new Map<string, DerivedFact[]>();
  const derivationSteps: DerivationStep[] = [];
  const derivationByFactId = new Map<string, DerivationStep>();
  const seenDerivedAtomKeys = new Set<string>();
  const factIndex = createFactIndex(kb, workingMemory, extraFacts);
  let sequence = 0;

  for (const bucket of kb.factRulesByStratum) {
    // Evaluate every rule in this stratum against strictly lower-stratum derived facts only.
    // Newly derived facts are appended to `derivedFacts`, `derivedFactsByPredicate`, and
    // `factIndex` only after all rules in this stratum have finished.
    const stratumContext: UnificationContext = {
      kb,
      workingMemory,
      derivedFacts,
      derivedFactsByPredicate,
      extraFacts,
      inputBindings,
      factIndex,
      ...(isAtomComplete !== undefined ? { isAtomComplete } : {})
    };

    const stratumDerived: DerivedFact[] = [];

    for (const rule of bucket.rules) {
      if (!isFactRuleActive(rule)) continue;

      const evaluation = evaluateConditionClauses(rule.when, stratumContext);
      if (evaluation.truth !== "true" || evaluation.matches.length === 0) {
        continue;
      }

      const assertedTruth: TruthValue = rule.assertTruth ?? "true";

      for (const match of evaluation.matches) {
        const groundedAtom = substituteAtom(rule.assert, match.bindings);
        if (!isGroundAtom(groundedAtom)) continue;

        const dedupeKey = fastAtomKey(groundedAtom, assertedTruth);
        if (seenDerivedAtomKeys.has(dedupeKey)) continue;
        seenDerivedAtomKeys.add(dedupeKey);

        const factId = `derived_${String(workingMemory.stepIndex)}_s${String(bucket.stratum)}_${String(sequence)}`;
        sequence += 1;

        const sortedBindings = sortBindings(match.bindings);
        const matchStrength = averageMatchStrength(match.matchStrengths);
        const derivationStep: DerivationStep = {
          id: `drv_${factId}`,
          kind: "fact_rule",
          sourceId: rule.id,
          atom: groundedAtom,
          truth: assertedTruth,
          bindings: { ...sortedBindings },
          layer: rule.layer,
          evidenceGrade: rule.evidenceGrade,
          children: [...match.derivationSteps]
        };

        stratumDerived.push({
          id: factId,
          predicate: groundedAtom.predicate,
          args: groundedAtom.args,
          truth: assertedTruth,
          ruleId: rule.id,
          stratum: bucket.stratum,
          layer: rule.layer,
          evidenceGrade: rule.evidenceGrade,
          bindings: sortedBindings,
          supportingIds: [...match.supportingIds],
          ...(matchStrength !== undefined ? { matchStrength } : {}),
          derivationStep
        });
      }
    }

    for (const fact of stratumDerived) {
      derivedFacts.push(fact);
      derivationSteps.push(fact.derivationStep);
      derivationByFactId.set(fact.id, fact.derivationStep);

      const list = derivedFactsByPredicate.get(fact.predicate);
      if (list !== undefined) {
        list.push(fact);
      } else {
        derivedFactsByPredicate.set(fact.predicate, [fact]);
      }
      factIndex.addDerivedFact(fact);
    }
  }

  const state: InferenceState = {
    snapshotId: workingMemory.snapshotId,
    modelDigest: kb.modelDigest,
    stepIndex: workingMemory.stepIndex,
    derivedFacts: Object.freeze(derivedFacts),
    derivedFactsByPredicate,
    derivationSteps: Object.freeze(derivationSteps),
    derivationByFactId,
    extraFacts,
    inputBindings,
    kb
  };
  factIndexByInferenceState.set(state, factIndex);
  if (isAtomComplete !== undefined) {
    completenessByInferenceState.set(state, isAtomComplete);
  }
  return state;
}

/** Builds a read-only UnificationContext from a completed InferenceState and WorkingMemoryState. */
export function buildUnificationContext(
  inferenceState: InferenceState,
  workingMemory: WorkingMemoryState,
  overrideInputBindings?: Readonly<Record<string, JsonValue>>,
  isAtomComplete?: (atom: FactAtom) => boolean
): UnificationContext {
  const mergedInputs: Record<string, JsonValue> = {
    ...inferenceState.inputBindings,
    ...(overrideInputBindings ?? {})
  };
  const resolvedCompleteness = isAtomComplete ?? completenessByInferenceState.get(inferenceState);
  let factIndex = factIndexByInferenceState.get(inferenceState);
  if (
    factIndex === undefined ||
    factIndex.kb !== inferenceState.kb ||
    factIndex.workingMemory !== workingMemory ||
    factIndex.extraFactsRef !== inferenceState.extraFacts
  ) {
    factIndex = createFactIndex(
      inferenceState.kb,
      workingMemory,
      inferenceState.extraFacts,
      inferenceState.derivedFactsByPredicate
    );
    factIndexByInferenceState.set(inferenceState, factIndex);
  }
  return {
    kb: inferenceState.kb,
    workingMemory,
    derivedFacts: inferenceState.derivedFacts,
    derivedFactsByPredicate: inferenceState.derivedFactsByPredicate,
    extraFacts: inferenceState.extraFacts,
    inputBindings: Object.freeze(mergedInputs),
    factIndex,
    ...(resolvedCompleteness !== undefined ? { isAtomComplete: resolvedCompleteness } : {})
  };
}
