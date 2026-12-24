import type { SymbolicObservation, TransitionRule } from "@fluxiq/contracts/connections";
import type { ObservedTransitionSample } from "../index.ts";

export function makeObs(
  id: string,
  predicate: string,
  args: SymbolicObservation["args"],
  extra: Partial<SymbolicObservation> = {}
): SymbolicObservation {
  return {
    id,
    predicate,
    args,
    truth: "true",
    stepIndex: 0,
    observedAtMs: 1_000,
    evidenceGrade: "observed_fact",
    ...extra
  };
}

export function buildPositiveDossierSample(input: {
  readonly sampleId: string;
  readonly contextKey: string;
  readonly nodeId: string;
  readonly parentId: string;
  readonly volatileLabel: string;
  readonly queryTerm: string;
  readonly observedAtMs: number;
  readonly matchStrength: number;
  readonly includeAuthenticatedState?: boolean;
}): ObservedTransitionSample {
  const beforeObservations: SymbolicObservation[] = [
    makeObs(
      `${input.sampleId}:offers`,
      "offers_action",
      [
        { kind: "nodeId", nodeId: input.nodeId },
        { kind: "literal", value: "activate" }
      ],
      { nodeId: input.nodeId, observedAtMs: input.observedAtMs }
    ),
    makeObs(
      `${input.sampleId}:role`,
      "node_attr",
      [
        { kind: "nodeId", nodeId: input.nodeId },
        { kind: "literal", value: "role" },
        { kind: "literal", value: "dossier" }
      ],
      { nodeId: input.nodeId, observedAtMs: input.observedAtMs }
    ),
    makeObs(
      `${input.sampleId}:label`,
      "node_attr",
      [
        { kind: "nodeId", nodeId: input.nodeId },
        { kind: "literal", value: "label" },
        { kind: "literal", value: input.volatileLabel }
      ],
      { nodeId: input.nodeId, observedAtMs: input.observedAtMs }
    ),
    makeObs(
      `${input.sampleId}:category`,
      "node_attr",
      [
        { kind: "nodeId", nodeId: input.nodeId },
        { kind: "literal", value: "category" },
        { kind: "literal", value: input.queryTerm }
      ],
      { nodeId: input.nodeId, observedAtMs: input.observedAtMs }
    ),
    makeObs(
      `${input.sampleId}:phrase`,
      "phrase_concept",
      [
        { kind: "nodeId", nodeId: input.nodeId },
        { kind: "literal", value: "open_record" },
        { kind: "literal", value: "positive" }
      ],
      {
        nodeId: input.nodeId,
        evidenceGrade: "linguistic_hypothesis",
        matchStrength: input.matchStrength,
        observedAtMs: input.observedAtMs
      }
    ),
    makeObs(
      `${input.sampleId}:child`,
      "child_of",
      [
        { kind: "nodeId", nodeId: input.nodeId },
        { kind: "nodeId", nodeId: input.parentId }
      ],
      { nodeId: input.nodeId, observedAtMs: input.observedAtMs }
    ),
    makeObs(
      `${input.sampleId}:parent_role`,
      "node_attr",
      [
        { kind: "nodeId", nodeId: input.parentId },
        { kind: "literal", value: "role" },
        { kind: "literal", value: "record_list" }
      ],
      { nodeId: input.parentId, observedAtMs: input.observedAtMs }
    )
  ];

  if (input.includeAuthenticatedState === true) {
    beforeObservations.push(
      makeObs(
        `${input.sampleId}:auth`,
        "view_state",
        [{ kind: "literal", value: "authenticated" }],
        { observedAtMs: input.observedAtMs }
      )
    );
  }

  return {
    sampleId: input.sampleId,
    contextKey: input.contextKey,
    beforeObservations,
    action: "activate",
    targetNodeId: input.nodeId,
    targetAttributes: {
      role: "dossier",
      label: input.volatileLabel,
      category: input.queryTerm,
      internalTag: `volatile-tag-${input.sampleId}`
    },
    afterObservations: [
      makeObs(
        `${input.sampleId}:after_open`,
        "view_state",
        [{ kind: "literal", value: "dossier_opened" }],
        { stepIndex: 1, observedAtMs: input.observedAtMs + 50 }
      )
    ],
    stateDiff: {
      nodesAdded: [`summary_${input.sampleId}`],
      nodesRemoved: [],
      attrsChanged: [],
      contextChanged: [
        {
          field: "screen",
          previousValue: "portal_lobby",
          nextValue: "dossier_detail"
        }
      ],
      actionId: "activate",
      targetNodeId: input.nodeId,
      recordedAtMs: input.observedAtMs + 50
    },
    outcome: "matched",
    inputBindings: {
      topic: input.queryTerm
    },
    observedAtMs: input.observedAtMs
  };
}

export function buildUnguardedDossierRule(
  id: string,
  supportIds: readonly string[],
  grade: TransitionRule["evidenceGrade"] = "hypothesis"
): TransitionRule {
  return {
    kind: "transition",
    id,
    layer: "l2_5_workspace",
    evidenceGrade: grade,
    provenance: {
      supportCount: supportIds.length,
      distinctContextCount: supportIds.length,
      logicalCounterexampleCount: 0,
      environmentFaultCount: 0,
      specificity: 2,
      recencyMs: 3_000,
      linguisticMatchStrength: 0.9,
      supportIds: [...supportIds],
      logicalCounterexampleIds: [],
      source: "learning.anti_unify"
    },
    when: [
      {
        atom: {
          predicate: "offers_action",
          args: [
            { kind: "variable", name: "$target", valueType: "nodeId" },
            { kind: "literal", value: "activate" }
          ]
        },
        expectedTruth: "true"
      },
      {
        atom: {
          predicate: "node_attr",
          args: [
            { kind: "variable", name: "$target", valueType: "nodeId" },
            { kind: "literal", value: "role" },
            { kind: "literal", value: "dossier" }
          ]
        },
        expectedTruth: "true"
      }
    ],
    do: {
      action: "activate",
      target: { kind: "variable", name: "$target", valueType: "nodeId" }
    },
    expect: [
      {
        kind: "context_changed",
        field: "screen",
        expectedValue: { kind: "literal", value: "dossier_detail" }
      }
    ],
    safety: "reversible"
  };
}
