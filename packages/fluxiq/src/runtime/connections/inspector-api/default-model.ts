import {
  computeKnowledgePackDigest,
  type ConditionClause,
  type ContrastiveProofTree,
  type FactAtom,
  type FactTerm,
  type KnowledgePack,
  type KnowledgePackDigestInput,
  type MethodRule,
  type TransitionRule
} from "@fluxiq/contracts/connections";
import { FLUXIQ_GLOBAL_MODEL_V1 } from "../global-model/index.ts";
import { compileKnowledgeBase } from "../knowledge-base/index.ts";
import { scoreCandidateRule } from "../planner/index.ts";
import { createConnectionsInspectorService } from "./service.ts";
import type { ConnectionsInspectorService } from "./types.ts";

const SAMPLE_GENERATED_AT_MS = 1_760_000_000_000;

function variable(name: string, valueType?: string): FactTerm {
  return valueType !== undefined
    ? { kind: "variable", name, valueType }
    : { kind: "variable", name };
}

function literal(value: string | number | boolean | null): FactTerm {
  return { kind: "literal", value };
}

function nodeIdTerm(nodeId: string): FactTerm {
  return { kind: "nodeId", nodeId };
}

function atom(predicate: string, ...args: FactTerm[]): FactAtom {
  return { predicate, args };
}

function clause(factAtom: FactAtom, expectedTruth: "true" | "false" | "unknown" = "true"): ConditionClause {
  return { atom: factAtom, expectedTruth };
}

const RULE_ADD_AVAILABLE_ITEM: TransitionRule = {
  kind: "transition",
  id: "l2.transition.activate-add-to-cart",
  name: "Activate add-to-cart control on purchasable container",
  description:
    "Activates an add_to_cart control nested inside a purchasable item container when the control is enabled.",
  layer: "l2_environment",
  evidenceGrade: "validated",
  safety: "reversible",
  provenance: {
    supportCount: 14,
    distinctContextCount: 5,
    logicalCounterexampleCount: 0,
    environmentFaultCount: 1,
    specificity: 4,
    recencyMs: SAMPLE_GENERATED_AT_MS - 1_200_000,
    linguisticMatchStrength: 0.94,
    supportIds: ["trace-catalog-01", "trace-catalog-02", "trace-catalog-03"],
    logicalCounterexampleIds: [],
    source: "sample-l2-catalog-pack"
  },
  when: [
    clause(atom("container_purchasable", variable("container", "nodeId")), "true"),
    clause(atom("child_of", variable("control", "nodeId"), variable("container", "nodeId")), "true"),
    clause(atom("phrase_concept", variable("control", "nodeId"), literal("add_to_cart"), literal("positive")), "true"),
    clause(atom("control_unavailable", variable("control", "nodeId")), "unknown")
  ],
  do: {
    action: "activate",
    target: variable("control", "nodeId")
  },
  expect: [
    { kind: "fact", atom: atom("cart_contains", variable("container", "nodeId")), truth: "true" },
    { kind: "attr_changed", target: variable("control", "nodeId"), attribute: "state", expectedValue: literal("added") }
  ],
  enabled: true
};

const RULE_FALLBACK_OPEN_ITEM: TransitionRule = {
  kind: "transition",
  id: "l2.transition.open-item-detail",
  name: "Inspect container details before acting",
  description: "Opens an item detail view when direct purchase controls are absent.",
  layer: "l2_environment",
  evidenceGrade: "corroborated",
  safety: "read_only",
  provenance: {
    supportCount: 6,
    distinctContextCount: 3,
    logicalCounterexampleCount: 0,
    environmentFaultCount: 0,
    specificity: 2,
    recencyMs: SAMPLE_GENERATED_AT_MS - 3_600_000,
    linguisticMatchStrength: 0.72,
    supportIds: ["trace-catalog-04"],
    logicalCounterexampleIds: [],
    source: "sample-l2-catalog-pack"
  },
  when: [
    clause(atom("phrase_concept", variable("control", "nodeId"), literal("open_item"), literal("neutral")), "true"),
    clause(atom("child_of", variable("control", "nodeId"), variable("container", "nodeId")), "true")
  ],
  do: {
    action: "activate",
    target: variable("control", "nodeId")
  },
  expect: [{ kind: "context_changed", field: "viewKind", expectedValue: literal("item_detail") }],
  enabled: true
};

const RULE_CONFIRM_ORDER: TransitionRule = {
  kind: "transition",
  id: "l2.transition.confirm-order",
  name: "Confirm final order submission",
  description: "Triggers a lasting order confirmation control once the cart container is ready.",
  layer: "l2_environment",
  evidenceGrade: "validated",
  safety: "lasting",
  provenance: {
    supportCount: 9,
    distinctContextCount: 4,
    logicalCounterexampleCount: 0,
    environmentFaultCount: 0,
    specificity: 3,
    recencyMs: SAMPLE_GENERATED_AT_MS - 2_400_000,
    linguisticMatchStrength: 0.91,
    supportIds: ["trace-checkout-01", "trace-checkout-02"],
    logicalCounterexampleIds: [],
    source: "sample-l2-catalog-pack"
  },
  when: [
    clause(atom("cart_contains", variable("container", "nodeId")), "true"),
    clause(atom("phrase_concept", variable("submitControl", "nodeId"), literal("checkout"), literal("positive")), "true"),
    clause(atom("view_blocked", variable("reason", "string")), "unknown")
  ],
  do: {
    action: "submit_order",
    target: variable("submitControl", "nodeId")
  },
  expect: [{ kind: "fact", atom: atom("workflow_status", literal("completed")), truth: "true" }],
  enabled: true
};

const RULE_OUTDATED_ADD: TransitionRule = {
  kind: "transition",
  id: "l2_5.transition.direct-add-without-availability-guard",
  name: "Unrefined add-to-cart shortcut",
  description:
    "Earlier induced rule missing an availability guard; flagged for refinement after encountering an unavailable container.",
  layer: "l2_5_workspace",
  evidenceGrade: "needs_refinement",
  safety: "reversible",
  provenance: {
    supportCount: 4,
    distinctContextCount: 1,
    logicalCounterexampleCount: 1,
    environmentFaultCount: 0,
    specificity: 2,
    recencyMs: SAMPLE_GENERATED_AT_MS - 7_200_000,
    linguisticMatchStrength: 0.85,
    supportIds: ["run-01", "run-02"],
    logicalCounterexampleIds: ["counterexample-unavailable-07"],
    source: "workspace-lgg-induction"
  },
  when: [
    clause(atom("container_price", variable("container", "nodeId"), variable("amount", "number"), variable("currency", "string")), "true"),
    clause(atom("phrase_concept", variable("control", "nodeId"), literal("add_to_cart"), literal("positive")), "true")
  ],
  do: {
    action: "activate",
    target: variable("control", "nodeId")
  },
  expect: [{ kind: "fact", atom: atom("cart_contains", variable("container", "nodeId")), truth: "true" }],
  enabled: true
};

const CHUNK_ACQUIRE_AVAILABLE_ITEM: MethodRule = {
  kind: "method",
  id: "l2_5.method.acquire-available-drinkware",
  name: "Chunk: Acquire available drinkware item",
  description:
    "Reusable hierarchical method chunk that selects a purchasable item, adds it to the cart, and proceeds toward order confirmation.",
  layer: "l2_5_workspace",
  evidenceGrade: "promoted",
  provenance: {
    supportCount: 18,
    distinctContextCount: 6,
    logicalCounterexampleCount: 0,
    environmentFaultCount: 0,
    specificity: 4,
    recencyMs: SAMPLE_GENERATED_AT_MS - 600_000,
    linguisticMatchStrength: 0.96,
    supportIds: ["trace-catalog-01", "trace-catalog-02", "trace-checkout-01"],
    logicalCounterexampleIds: [],
    source: "workspace-chunk-compiler"
  },
  goal: atom("acquire_item", variable("container", "nodeId")),
  when: [
    clause(atom("container_purchasable", variable("container", "nodeId")), "true"),
    clause(atom("view_blocked", variable("reason", "string")), "unknown")
  ],
  steps: [
    {
      kind: "action",
      ruleId: RULE_ADD_AVAILABLE_ITEM.id,
      action: { action: "activate", target: variable("control", "nodeId") }
    },
    {
      kind: "action",
      ruleId: RULE_CONFIRM_ORDER.id,
      action: { action: "submit_order", target: variable("submitControl", "nodeId") }
    }
  ],
  verify: [clause(atom("workflow_status", literal("completed")), "true")],
  lineage: {
    derivedFromRules: [RULE_ADD_AVAILABLE_ITEM.id, RULE_CONFIRM_ORDER.id],
    derivedFromObservationIds: ["obs-price-n12", "obs-avail-n13", "obs-control-n14"],
    compiledFlowId: "nodes/acquire-available-drinkware"
  },
  enabled: true
};

function buildSignedPack(payload: KnowledgePackDigestInput): KnowledgePack {
  return {
    ...payload,
    digest: computeKnowledgePackDigest(payload)
  };
}

const SAMPLE_L2_PACK = buildSignedPack({
  schemaVersion: "1.0.0",
  id: "fluxiq.sample.l2-catalog-workflow",
  version: "0.1.0",
  name: "Sample L2 Catalog Workflow Pack",
  description:
    "Domain-neutral sample environment-class transition rules demonstrating symbolic model inspection across layers and dimensions.",
  layer: "l2_environment",
  dependsOn: [FLUXIQ_GLOBAL_MODEL_V1.id],
  license: "Apache-2.0",
  facts: [],
  lexicon: [],
  rules: [RULE_ADD_AVAILABLE_ITEM, RULE_FALLBACK_OPEN_ITEM, RULE_CONFIRM_ORDER]
});

const SAMPLE_L2_5_PACK = buildSignedPack({
  schemaVersion: "1.0.0",
  id: "fluxiq.sample.l2_5-workspace-learned",
  version: "0.1.0",
  name: "Sample L2.5 Workspace Learned Pack",
  description:
    "Sample workspace-layer learned rules and compiled MethodRule chunk illustrating multi-dimensional provenance, counterexamples, and hierarchical decomposition.",
  layer: "l2_5_workspace",
  dependsOn: [FLUXIQ_GLOBAL_MODEL_V1.id, SAMPLE_L2_PACK.id],
  license: "Apache-2.0",
  facts: [],
  lexicon: [],
  rules: [RULE_OUTDATED_ADD, CHUNK_ACQUIRE_AVAILABLE_ITEM]
});

function buildSampleProofTrees(modelDigest: string): readonly ContrastiveProofTree[] {
  const addWinnerScore = scoreCandidateRule(RULE_ADD_AVAILABLE_ITEM, {
    nowMs: SAMPLE_GENERATED_AT_MS
  });
  const openRunnerUpScore = scoreCandidateRule(RULE_FALLBACK_OPEN_ITEM, {
    nowMs: SAMPLE_GENERATED_AT_MS
  });
  const outdatedRunnerUpScore = scoreCandidateRule(RULE_OUTDATED_ADD, {
    nowMs: SAMPLE_GENERATED_AT_MS
  });
  const confirmRunnerUpScore = scoreCandidateRule(RULE_CONFIRM_ORDER, {
    nowMs: SAMPLE_GENERATED_AT_MS
  });
  const chunkWinnerScore = scoreCandidateRule(CHUNK_ACQUIRE_AVAILABLE_ITEM, {
    nowMs: SAMPLE_GENERATED_AT_MS
  });

  const decisionAdd: ContrastiveProofTree = {
    id: "proof.sample.step-0-add-to-cart",
    snapshotId: "snap.catalog.drinkware.01",
    modelDigest,
    stepIndex: 0,
    decidedAtMs: SAMPLE_GENERATED_AT_MS,
    goalId: "goal.acquire.ceramic-mug",
    winner: {
      ruleId: RULE_ADD_AVAILABLE_ITEM.id,
      ruleKind: "transition",
      layer: RULE_ADD_AVAILABLE_ITEM.layer,
      evidenceGrade: RULE_ADD_AVAILABLE_ITEM.evidenceGrade,
      bindings: {
        container: nodeIdTerm("n10"),
        control: nodeIdTerm("n14")
      },
      scoreBreakdown: addWinnerScore,
      action: {
        action: "activate",
        target: nodeIdTerm("n14")
      }
    },
    scoreBreakdown: addWinnerScore,
    derivation: [
      {
        id: "deriv-purchasable-n10",
        kind: "fact_rule",
        sourceId: "l1.rule.container-purchasable-true",
        atom: atom("container_purchasable", nodeIdTerm("n10")),
        truth: "true",
        layer: "l1_global",
        evidenceGrade: "promoted",
        bindings: { parent: nodeIdTerm("n10") },
        children: [
          {
            id: "deriv-price-n10",
            kind: "fact_rule",
            sourceId: "l1.rule.container-price",
            atom: atom("container_price", nodeIdTerm("n10"), literal(14.5), literal("USD")),
            truth: "true",
            layer: "l1_global",
            evidenceGrade: "promoted",
            children: [
              {
                id: "obs-price-n12",
                kind: "observation",
                sourceId: "obs-price-n12",
                atom: atom("parsed_currency", nodeIdTerm("n12"), literal(14.5), literal("USD")),
                truth: "true",
                layer: "l3_task",
                evidenceGrade: "observed_fact"
              }
            ]
          },
          {
            id: "deriv-avail-n10",
            kind: "fact_rule",
            sourceId: "l1.rule.item-available-positive",
            atom: atom("item_available", nodeIdTerm("n10")),
            truth: "true",
            layer: "l1_global",
            evidenceGrade: "promoted",
            children: [
              {
                id: "obs-avail-n13",
                kind: "observation",
                sourceId: "obs-avail-n13",
                atom: atom("phrase_concept", nodeIdTerm("n13"), literal("available"), literal("positive")),
                truth: "true",
                layer: "l3_task",
                evidenceGrade: "observed_fact"
              }
            ]
          }
        ]
      },
      {
        id: "obs-control-n14",
        kind: "observation",
        sourceId: "l1.lex.add_to_cart",
        atom: atom("phrase_concept", nodeIdTerm("n14"), literal("add_to_cart"), literal("positive")),
        truth: "true",
        layer: "l1_global",
        evidenceGrade: "linguistic_hypothesis"
      }
    ],
    runnerUps: [
      {
        ruleId: RULE_FALLBACK_OPEN_ITEM.id,
        ruleKind: "transition",
        layer: RULE_FALLBACK_OPEN_ITEM.layer,
        evidenceGrade: RULE_FALLBACK_OPEN_ITEM.evidenceGrade,
        reason: "outranked",
        scoreBreakdown: openRunnerUpScore,
        detail: "Lower evidence grade (corroborated vs validated), fewer supporting contexts, and lower specificity."
      },
      {
        ruleId: RULE_OUTDATED_ADD.id,
        ruleKind: "transition",
        layer: RULE_OUTDATED_ADD.layer,
        evidenceGrade: RULE_OUTDATED_ADD.evidenceGrade,
        reason: "needs_refinement",
        scoreBreakdown: outdatedRunnerUpScore,
        detail: "Excluded until specialized because 1 logical counterexample (unavailable container) was recorded."
      },
      {
        ruleId: RULE_CONFIRM_ORDER.id,
        ruleKind: "transition",
        layer: RULE_CONFIRM_ORDER.layer,
        evidenceGrade: RULE_CONFIRM_ORDER.evidenceGrade,
        reason: "precondition_unknown",
        scoreBreakdown: confirmRunnerUpScore,
        failedConditions: [clause(atom("cart_contains", variable("container", "nodeId")), "true")],
        detail: "Required precondition cart_contains(?container) is currently unknown before adding the item."
      }
    ]
  };

  const decisionChunk: ContrastiveProofTree = {
    id: "proof.sample.step-1-chunk-fulfillment",
    snapshotId: "snap.catalog.drinkware.02",
    modelDigest,
    stepIndex: 1,
    decidedAtMs: SAMPLE_GENERATED_AT_MS + 12,
    goalId: "goal.acquire.ceramic-mug",
    winner: {
      ruleId: CHUNK_ACQUIRE_AVAILABLE_ITEM.id,
      ruleKind: "method",
      layer: CHUNK_ACQUIRE_AVAILABLE_ITEM.layer,
      evidenceGrade: CHUNK_ACQUIRE_AVAILABLE_ITEM.evidenceGrade,
      bindings: {
        container: nodeIdTerm("n10")
      },
      scoreBreakdown: chunkWinnerScore
    },
    scoreBreakdown: chunkWinnerScore,
    derivation: [
      {
        id: "deriv-chunk-guard",
        kind: "fact_rule",
        sourceId: "l1.rule.container-purchasable-true",
        atom: atom("container_purchasable", nodeIdTerm("n10")),
        truth: "true",
        layer: "l1_global",
        evidenceGrade: "promoted"
      },
      {
        id: "deriv-chunk-step-1",
        kind: "transition_rule",
        sourceId: RULE_ADD_AVAILABLE_ITEM.id,
        atom: atom("cart_contains", nodeIdTerm("n10")),
        truth: "true",
        layer: "l2_environment",
        evidenceGrade: "validated"
      }
    ],
    runnerUps: [
      {
        ruleId: RULE_ADD_AVAILABLE_ITEM.id,
        ruleKind: "transition",
        layer: RULE_ADD_AVAILABLE_ITEM.layer,
        evidenceGrade: RULE_ADD_AVAILABLE_ITEM.evidenceGrade,
        reason: "outranked",
        scoreBreakdown: addWinnerScore,
        detail: "Higher-layer promoted workspace MethodRule chunk outranked single-step L2 transition rule."
      },
      {
        ruleId: RULE_CONFIRM_ORDER.id,
        ruleKind: "transition",
        layer: RULE_CONFIRM_ORDER.layer,
        evidenceGrade: RULE_CONFIRM_ORDER.evidenceGrade,
        reason: "blocked_by_safety",
        scoreBreakdown: confirmRunnerUpScore,
        detail: "Lasting order submission requires explicit intent approval before direct execution."
      }
    ]
  };

  return [decisionAdd, decisionChunk];
}

let cachedDefaultService: ConnectionsInspectorService | undefined;

/**
 * Creates (and caches) a ready-to-inspect symbolic model service preloaded with
 * `FLUXIQ_GLOBAL_MODEL_V1` (571 Schema.org + Open English WordNet + L1 facts,
 * 123 lexicon entries, 25 L1 rules), sample L2/L2.5 packs, and scored contrastive proof trees.
 */
export function createDefaultConnectionsInspectorService(): ConnectionsInspectorService {
  if (cachedDefaultService === undefined) {
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V1, SAMPLE_L2_PACK, SAMPLE_L2_5_PACK]);
    const proofTrees = buildSampleProofTrees(kb.modelDigest);
    cachedDefaultService = createConnectionsInspectorService({
      kb,
      proofTrees,
      generatedAtMs: SAMPLE_GENERATED_AT_MS
    });
  }
  return cachedDefaultService;
}
