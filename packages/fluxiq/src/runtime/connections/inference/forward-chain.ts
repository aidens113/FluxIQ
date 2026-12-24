import type { DerivationStep, FactRule, TruthValue } from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import type { WorkingMemoryState } from "../working-memory/index.ts";
import { buildAtomKey, isGroundAtom, sortBindings, substituteAtom } from "./terms.ts";
import type {
  DerivedFact,
  InferenceState,
  StratifiedInferenceInput,
  UnificationContext
} from "./types.ts";
import { evaluateConditionClauses } from "./unify.ts";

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
 * Pure and deterministic: never mutates `kb` or `workingMemory`.
 */
export function runStratifiedInference(input: StratifiedInferenceInput): InferenceState {
  const { kb, workingMemory } = input;
  const extraFacts = input.extraFacts !== undefined ? [...input.extraFacts] : [];
  const inputBindings: Readonly<Record<string, JsonValue>> =
    input.inputBindings !== undefined ? Object.freeze({ ...input.inputBindings }) : Object.freeze({});

  const derivedFacts: DerivedFact[] = [];
  const derivedFactsByPredicate = new Map<string, DerivedFact[]>();
  const derivationSteps: DerivationStep[] = [];
  const derivationByFactId = new Map<string, DerivationStep>();
  const seenDerivedAtomKeys = new Set<string>();
  let sequence = 0;

  for (const bucket of kb.factRulesByStratum) {
    // Evaluate every rule in this stratum against strictly lower-stratum derived facts only.
    const stratumContext: UnificationContext = {
      kb,
      workingMemory,
      derivedFacts: [...derivedFacts],
      derivedFactsByPredicate: new Map(
        [...derivedFactsByPredicate.entries()].map(([pred, list]) => [pred, [...list]])
      ),
      extraFacts,
      inputBindings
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

        const dedupeKey = buildAtomKey(groundedAtom, assertedTruth);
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
    }
  }

  return {
    snapshotId: workingMemory.snapshotId,
    modelDigest: kb.modelDigest,
    stepIndex: workingMemory.stepIndex,
    derivedFacts: Object.freeze(derivedFacts),
    derivedFactsByPredicate,
    derivationSteps: Object.freeze(derivationSteps),
    derivationByFactId,
    extraFacts: Object.freeze(extraFacts),
    inputBindings,
    kb
  };
}

/** Builds a read-only UnificationContext from a completed InferenceState and WorkingMemoryState. */
export function buildUnificationContext(
  inferenceState: InferenceState,
  workingMemory: WorkingMemoryState,
  overrideInputBindings?: Readonly<Record<string, JsonValue>>
): UnificationContext {
  const mergedInputs: Record<string, JsonValue> = {
    ...inferenceState.inputBindings,
    ...(overrideInputBindings ?? {})
  };
  return {
    kb: inferenceState.kb,
    workingMemory,
    derivedFacts: inferenceState.derivedFacts,
    derivedFactsByPredicate: inferenceState.derivedFactsByPredicate,
    extraFacts: inferenceState.extraFacts,
    inputBindings: Object.freeze(mergedInputs)
  };
}
