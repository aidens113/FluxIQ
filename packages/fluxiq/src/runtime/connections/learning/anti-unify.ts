import {
  transitionRuleSchema,
  type ActionSafetyLevel,
  type ConditionClause,
  type FactTerm,
  type SymbolicObservation
} from "@fluxiq/contracts/connections";
import type { Environment } from "@fluxiq/contracts/environment-nodes";
import { compareCodeUnits } from "../knowledge-base/index.ts";
import {
  allEqualPrimitives,
  deriveActionSpec,
  deriveCommonExpectations,
  extractGroundViewAtoms,
  generalizeTermAcrossSamples,
  isExposedNonSecretAttribute,
  isJsonPrimitive,
  TARGET_VAR_TERM,
  type LiteralPrimitive
} from "./expectation-induction.ts";
import { classifyExecutionOutcome } from "./fault-classifier.ts";
import type {
  GeneralizedBindingVariable,
  InduceTransitionRuleInput,
  InductionCandidateResult,
  ObservedTransitionSample
} from "./types.ts";

const PARENT_VAR_TERM: FactTerm = Object.freeze({
  kind: "variable",
  name: "$parent",
  valueType: "nodeId"
});

const DEFAULT_LINGUISTIC_STRENGTH = 0.85;
const PRECISION_FACTOR = 10_000;

function deriveActionSafety(environment: Environment, actionName: string): ActionSafetyLevel {
  const declaration = environment.actions[actionName];
  if (declaration === undefined || declaration.lasting !== undefined) {
    return "lasting";
  }
  if (declaration.returns === "data") {
    return "read_only";
  }
  return "reversible";
}

function extractNodeAttributesForSample(
  sample: ObservedTransitionSample,
  nodeId: string,
  environment: Environment
): Map<string, LiteralPrimitive> {
  const attrs = new Map<string, LiteralPrimitive>();

  for (const obs of sample.beforeObservations) {
    if (obs.truth !== "true" || obs.predicate !== "node_attr") continue;
    const nodeArg = obs.args[0];
    const attrArg = obs.args[1];
    const valArg = obs.args[2];
    if (nodeArg?.kind !== "nodeId" || nodeArg.nodeId !== nodeId) continue;
    if (attrArg?.kind !== "literal" || typeof attrArg.value !== "string") continue;
    if (valArg?.kind !== "literal") continue;
    if (!isExposedNonSecretAttribute(environment, attrArg.value)) continue;
    if (!attrs.has(attrArg.value)) {
      attrs.set(attrArg.value, valArg.value);
    }
  }

  if (nodeId === sample.targetNodeId && sample.targetAttributes !== undefined) {
    for (const attrName of Object.keys(sample.targetAttributes).sort(compareCodeUnits)) {
      if (attrs.has(attrName)) continue;
      if (!isExposedNonSecretAttribute(environment, attrName)) continue;
      const rawValue = sample.targetAttributes[attrName];
      if (isJsonPrimitive(rawValue)) {
        attrs.set(attrName, rawValue);
      }
    }
  }

  return attrs;
}

function extractNodePhraseConcepts(
  observations: readonly SymbolicObservation[],
  nodeId: string
): Map<string, { readonly concept: string; readonly polarity: string; readonly strength: number }> {
  const concepts = new Map<
    string,
    { readonly concept: string; readonly polarity: string; readonly strength: number }
  >();

  for (const obs of observations) {
    if (obs.truth !== "true" || obs.predicate !== "phrase_concept") continue;
    const nodeArg = obs.args[0];
    const conceptArg = obs.args[1];
    const polarityArg = obs.args[2];
    if (nodeArg?.kind !== "nodeId" || nodeArg.nodeId !== nodeId) continue;
    if (conceptArg?.kind !== "literal" || typeof conceptArg.value !== "string") continue;
    if (polarityArg?.kind !== "literal" || typeof polarityArg.value !== "string") continue;

    const key = `${conceptArg.value}::${polarityArg.value}`;
    const strength = obs.matchStrength ?? DEFAULT_LINGUISTIC_STRENGTH;
    const existing = concepts.get(key);
    if (existing === undefined || strength > existing.strength) {
      concepts.set(key, {
        concept: conceptArg.value,
        polarity: polarityArg.value,
        strength
      });
    }
  }

  return concepts;
}

function findParentNodeId(sample: ObservedTransitionSample): string | undefined {
  if (sample.targetNodeId === undefined) return undefined;
  for (const obs of sample.beforeObservations) {
    if (obs.truth !== "true" || obs.predicate !== "child_of") continue;
    const childArg = obs.args[0];
    const parentArg = obs.args[1];
    if (
      childArg?.kind === "nodeId" &&
      childArg.nodeId === sample.targetNodeId &&
      parentArg?.kind === "nodeId"
    ) {
      return parentArg.nodeId;
    }
  }
  return undefined;
}

function collectParentStructuralClauses(
  positiveSamples: readonly ObservedTransitionSample[],
  environment: Environment,
  linguisticStrengths: number[]
): ConditionClause[] {
  const parentIds = positiveSamples.map(findParentNodeId);
  if (!parentIds.every((id): id is string => id !== undefined)) return [];

  const parentClauses: ConditionClause[] = [];

  const parentAttrMaps = positiveSamples.map((sample, index) =>
    extractNodeAttributesForSample(sample, parentIds[index] ?? "", environment)
  );
  const firstParentAttrs = parentAttrMaps[0];
  if (firstParentAttrs !== undefined) {
    const commonParentAttrs = [...firstParentAttrs.keys()]
      .filter((attrName) => parentAttrMaps.every((map) => map.has(attrName)))
      .sort(compareCodeUnits);

    for (const attrName of commonParentAttrs) {
      const values: LiteralPrimitive[] = [];
      for (const map of parentAttrMaps) {
        const val = map.get(attrName);
        if (val !== undefined) values.push(val);
      }
      if (allEqualPrimitives(values) && values[0] !== undefined) {
        parentClauses.push({
          atom: {
            predicate: "node_attr",
            args: [
              PARENT_VAR_TERM,
              { kind: "literal", value: attrName },
              { kind: "literal", value: values[0] }
            ]
          },
          expectedTruth: "true"
        });
      }
    }
  }

  const parentConceptMaps = positiveSamples.map((sample, index) =>
    extractNodePhraseConcepts(sample.beforeObservations, parentIds[index] ?? "")
  );
  const firstParentConcepts = parentConceptMaps[0];
  if (firstParentConcepts !== undefined) {
    const commonParentConceptKeys = [...firstParentConcepts.keys()]
      .filter((key) => parentConceptMaps.every((map) => map.has(key)))
      .sort(compareCodeUnits);

    for (const key of commonParentConceptKeys) {
      const exemplar = firstParentConcepts.get(key);
      if (exemplar === undefined) continue;
      parentClauses.push({
        atom: {
          predicate: "phrase_concept",
          args: [
            PARENT_VAR_TERM,
            { kind: "literal", value: exemplar.concept },
            { kind: "literal", value: exemplar.polarity }
          ]
        },
        expectedTruth: "true"
      });
      for (const map of parentConceptMaps) {
        const matched = map.get(key);
        if (matched !== undefined) linguisticStrengths.push(matched.strength);
      }
    }
  }

  if (parentClauses.length === 0) return [];
  return [
    {
      atom: { predicate: "child_of", args: [TARGET_VAR_TERM, PARENT_VAR_TERM] },
      expectedTruth: "true"
    },
    ...parentClauses
  ];
}

/**
 * Induces a generalized, explainable `TransitionRule` from positive execution samples using
 * typed Least General Generalization (Plotkin's LGG):
 * - Preserves shared target/parent structural clauses (`offers_action`, `role`, `phrase_concept`, constant `node_attr`).
 * - Generalizes varying values matching `inputBindings` into typed `$var` bindings.
 * - Drops volatile non-matching values.
 * - Derives common `TransitionExpectation[]` from `stateDiff`s and populates full `RuleProvenance` + fail-closed `safety`.
 */
export function induceTransitionRuleFromSamples(
  input: InduceTransitionRuleInput
): InductionCandidateResult {
  const positiveSamples: ObservedTransitionSample[] = [];
  const ignoredFaultSampleIds: string[] = [];
  const ignoredCounterexampleSampleIds: string[] = [];

  for (const sample of input.samples) {
    const classification = classifyExecutionOutcome(sample);
    if (classification === "positive") {
      positiveSamples.push(sample);
    } else if (classification === "environment_fault") {
      ignoredFaultSampleIds.push(sample.sampleId);
    } else {
      ignoredCounterexampleSampleIds.push(sample.sampleId);
    }
  }

  const firstSample = positiveSamples[0];
  if (firstSample === undefined) {
    return {
      ok: false,
      positiveSampleIds: [],
      ignoredFaultSampleIds,
      ignoredCounterexampleSampleIds,
      generalizedVariables: [],
      droppedVolatileAttributes: [],
      reasons: ["No positive transition samples were provided for induction."]
    };
  }

  const sharedAction = firstSample.action;
  if (!positiveSamples.every((sample) => sample.action === sharedAction)) {
    return {
      ok: false,
      positiveSampleIds: positiveSamples.map((sample) => sample.sampleId),
      ignoredFaultSampleIds,
      ignoredCounterexampleSampleIds,
      generalizedVariables: [],
      droppedVolatileAttributes: [],
      reasons: ["All positive samples must share the same action to induce one TransitionRule."]
    };
  }

  if (!Object.hasOwn(input.environment.actions, sharedAction)) {
    return {
      ok: false,
      positiveSampleIds: positiveSamples.map((sample) => sample.sampleId),
      ignoredFaultSampleIds,
      ignoredCounterexampleSampleIds,
      generalizedVariables: [],
      droppedVolatileAttributes: [],
      reasons: [
        `Action "${sharedAction}" is not declared on environment "${input.environment.id}".`
      ]
    };
  }

  const hasTargetNode = positiveSamples.every((sample) => sample.targetNodeId !== undefined);
  const whenClauses: ConditionClause[] = [];
  const generalizedVarsByKey = new Map<string, GeneralizedBindingVariable>();
  const droppedVolatileAttributes: string[] = [];
  const linguisticStrengths: number[] = [];

  if (hasTargetNode) {
    whenClauses.push({
      atom: {
        predicate: "offers_action",
        args: [TARGET_VAR_TERM, { kind: "literal", value: sharedAction }]
      },
      expectedTruth: "true"
    });

    const targetAttrMaps = positiveSamples.map((sample) =>
      extractNodeAttributesForSample(sample, sample.targetNodeId ?? "", input.environment)
    );
    const firstAttrs = targetAttrMaps[0];
    if (firstAttrs !== undefined) {
      const commonAttrNames = [...firstAttrs.keys()]
        .filter((attrName) => targetAttrMaps.every((map) => map.has(attrName)))
        .sort(compareCodeUnits);

      for (const attrName of commonAttrNames) {
        const values: LiteralPrimitive[] = [];
        for (const map of targetAttrMaps) {
          const val = map.get(attrName);
          if (val !== undefined) values.push(val);
        }

        const generalizedTerm = generalizeTermAcrossSamples(
          positiveSamples,
          values,
          generalizedVarsByKey
        );
        if (generalizedTerm !== undefined) {
          whenClauses.push({
            atom: {
              predicate: "node_attr",
              args: [TARGET_VAR_TERM, { kind: "literal", value: attrName }, generalizedTerm]
            },
            expectedTruth: "true"
          });
        } else {
          droppedVolatileAttributes.push(attrName);
        }
      }
    }

    const targetConceptMaps = positiveSamples.map((sample) =>
      extractNodePhraseConcepts(sample.beforeObservations, sample.targetNodeId ?? "")
    );
    const firstConcepts = targetConceptMaps[0];
    if (firstConcepts !== undefined) {
      const commonConceptKeys = [...firstConcepts.keys()]
        .filter((key) => targetConceptMaps.every((map) => map.has(key)))
        .sort(compareCodeUnits);

      for (const key of commonConceptKeys) {
        const sampleEntries = targetConceptMaps
          .map((map) => map.get(key))
          .filter((entry): entry is NonNullable<typeof entry> => entry !== undefined);
        const exemplar = sampleEntries[0];
        if (exemplar === undefined) continue;

        whenClauses.push({
          atom: {
            predicate: "phrase_concept",
            args: [
              TARGET_VAR_TERM,
              { kind: "literal", value: exemplar.concept },
              { kind: "literal", value: exemplar.polarity }
            ]
          },
          expectedTruth: "true"
        });

        for (const entry of sampleEntries) {
          linguisticStrengths.push(entry.strength);
        }
      }
    }

    whenClauses.push(
      ...collectParentStructuralClauses(positiveSamples, input.environment, linguisticStrengths)
    );
  }

  const viewAtomMaps = positiveSamples.map((sample) =>
    extractGroundViewAtoms(sample.beforeObservations, sample.beforeFacts, input.environment)
  );
  const firstViewAtoms = viewAtomMaps[0];
  if (firstViewAtoms !== undefined) {
    for (const key of [...firstViewAtoms.keys()].sort(compareCodeUnits)) {
      if (viewAtomMaps.every((map) => map.has(key))) {
        const atom = firstViewAtoms.get(key);
        if (atom !== undefined) {
          whenClauses.push({ atom, expectedTruth: "true" });
        }
      }
    }
  }

  const doSpec = deriveActionSpec(
    sharedAction,
    positiveSamples,
    hasTargetNode,
    generalizedVarsByKey
  );
  const expectList = deriveCommonExpectations(
    positiveSamples,
    input.environment,
    hasTargetNode,
    generalizedVarsByKey
  );

  const supportIds = [...new Set(positiveSamples.map((sample) => sample.sampleId))].sort(
    compareCodeUnits
  );
  const distinctContextCount = new Set(positiveSamples.map((sample) => sample.contextKey)).size;
  const recencyMs = positiveSamples.reduce(
    (latest, sample) => Math.max(latest, sample.observedAtMs ?? 0),
    input.nowMs ?? 0
  );
  const rawLinguisticStrength =
    linguisticStrengths.length > 0
      ? linguisticStrengths.reduce((sum, value) => sum + value, 0) / linguisticStrengths.length
      : 0;
  const linguisticMatchStrength = Math.min(
    1,
    Math.max(0, Math.round(rawLinguisticStrength * PRECISION_FACTOR) / PRECISION_FACTOR)
  );

  const rule = transitionRuleSchema.parse({
    kind: "transition",
    id: input.ruleId,
    ...(input.name !== undefined ? { name: input.name } : {}),
    ...(input.description !== undefined ? { description: input.description } : {}),
    layer: input.layer ?? "l2_5_workspace",
    evidenceGrade: "hypothesis",
    provenance: {
      supportCount: supportIds.length,
      distinctContextCount,
      logicalCounterexampleCount: 0,
      environmentFaultCount: ignoredFaultSampleIds.length,
      specificity: whenClauses.length,
      recencyMs,
      linguisticMatchStrength,
      supportIds,
      logicalCounterexampleIds: [],
      source: input.source ?? "learning.anti_unify",
      updatedAtMs: input.nowMs ?? recencyMs
    },
    when: whenClauses,
    do: doSpec,
    expect: expectList,
    safety: deriveActionSafety(input.environment, sharedAction)
  });

  const generalizedVariables = [...generalizedVarsByKey.values()].sort((left, right) =>
    compareCodeUnits(left.variableName, right.variableName)
  );
  const reasons: string[] = [
    `Induced TransitionRule "${rule.id}" for action "${sharedAction}" from ${String(supportIds.length)} positive sample(s) across ${String(distinctContextCount)} distinct context(s).`
  ];
  if (generalizedVariables.length > 0) {
    reasons.push(
      `Generalized ${String(generalizedVariables.length)} variable binding(s): ${generalizedVariables.map((v) => v.variableName).join(", ")}.`
    );
  }
  if (droppedVolatileAttributes.length > 0) {
    reasons.push(
      `Dropped ${String(droppedVolatileAttributes.length)} volatile attribute(s): ${droppedVolatileAttributes.join(", ")}.`
    );
  }
  if (ignoredFaultSampleIds.length > 0) {
    reasons.push(
      `Ignored ${String(ignoredFaultSampleIds.length)} transient environment fault sample(s) without penalizing induction.`
    );
  }

  return {
    ok: true,
    rule,
    positiveSampleIds: supportIds,
    ignoredFaultSampleIds,
    ignoredCounterexampleSampleIds,
    generalizedVariables,
    droppedVolatileAttributes,
    reasons
  };
}
