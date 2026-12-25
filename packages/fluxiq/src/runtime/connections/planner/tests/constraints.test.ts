import { describe, expect, it } from "vitest";
import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
import type {
  FactRule,
  KnowledgeFact,
  KnowledgeLayer,
  KnowledgePack
} from "@fluxiq/contracts/connections";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { SHARED_BENCHMARK_ENVIRONMENT } from "../../benchmarks/index.ts";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { groundAttributeText } from "../../grounding/index.ts";
import { runStratifiedInference } from "../../inference/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";
import {
  DEFAULT_FIELD_PROJECTIONS,
  evaluateGoalConstraintsForCandidate,
  resolveFieldProjections,
  resolveFieldValueForCandidate
} from "../index.ts";

function makeProvenance() {
  return {
    supportCount: 3,
    distinctContextCount: 2,
    logicalCounterexampleCount: 0,
    environmentFaultCount: 0,
    specificity: 2,
    recencyMs: 1_000,
    linguisticMatchStrength: 1,
    supportIds: ["obs-1"],
    logicalCounterexampleIds: [],
    source: "unit-test"
  };
}

function makeFactRule(
  id: string,
  whenAttr: string,
  whenValue: string,
  predicate: string,
  extraLiteral?: string | number | boolean,
  assertTruth?: "true" | "false"
): FactRule {
  return {
    kind: "fact",
    id,
    layer: "l2_environment",
    evidenceGrade: "validated",
    provenance: makeProvenance(),
    stratum: 0,
    when: [
      {
        atom: {
          predicate: "node_attr",
          args: [
            { kind: "variable", name: "node" },
            { kind: "literal", value: whenAttr },
            { kind: "literal", value: whenValue }
          ]
        }
      }
    ],
    assert: {
      predicate,
      args:
        extraLiteral === undefined
          ? [{ kind: "variable", name: "node" }]
          : [
              { kind: "variable", name: "node" },
              { kind: "literal", value: extraLiteral }
            ]
    },
    ...(assertTruth === undefined ? {} : { assertTruth })
  };
}

function makePack(
  id: string,
  layer: KnowledgeLayer,
  facts: readonly KnowledgeFact[],
  rules: readonly FactRule[] = []
): KnowledgePack {
  const payload = {
    schemaVersion: "1.0.0" as const,
    id,
    version: "0.1.0",
    name: `Pack ${id}`,
    layer,
    dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id],
    facts: [...facts],
    lexicon: [],
    rules: [...rules]
  };
  return { ...payload, digest: computeKnowledgePackDigest(payload) };
}

function makeProjectionFact(
  id: string,
  fieldName: string,
  derivedPredicate: string,
  argIndex: number,
  mode: string,
  layer: KnowledgeLayer = "l2_environment"
): KnowledgeFact {
  return {
    id,
    predicate: "field_projection",
    args: [
      { kind: "literal", value: fieldName },
      { kind: "literal", value: derivedPredicate },
      { kind: "literal", value: argIndex },
      { kind: "literal", value: mode }
    ],
    layer,
    evidenceGrade: "validated"
  };
}

function buildState(
  packs: readonly KnowledgePack[],
  view: EnvironmentView,
  buildExtraFacts?: (nodeId: string) => readonly KnowledgeFact[]
) {
  const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, ...packs], SHARED_BENCHMARK_ENVIRONMENT);
  const workingMemory = ingestEnvironmentView({
    environment: SHARED_BENCHMARK_ENVIRONMENT,
    view,
    lexicon: kb.lexicon,
    groundText: (input) =>
      groundAttributeText({
        nodeId: input.nodeId,
        attribute: input.attribute,
        text: input.text,
        lexicon: input.lexicon ?? kb.lexicon,
        stepIndex: input.stepIndex,
        observedAtMs: input.observedAtMs
      }),
    viewSequence: 0,
    observedAtMs: 5_000
  });
  const [nodeId] = [...workingMemory.nodes.keys()];
  if (nodeId === undefined) {
    throw new Error("Expected ingested working memory to contain at least one node.");
  }
  const inferenceState = runStratifiedInference({
    kb,
    workingMemory,
    extraFacts: buildExtraFacts === undefined ? [] : buildExtraFacts(nodeId)
  });
  return { kb, workingMemory, inferenceState, nodeId };
}

describe("planner/constraints declarative field_projection", () => {
  it("resolves custom domain-neutral numeric, boolean, and string fields via KB field_projection facts", () => {
    const pack = makePack(
      "test.constraints.custom",
      "l2_environment",
      [
        makeProjectionFact("proj.mass", "mass", "entity_mass", 1, "number"),
        makeProjectionFact("proj.ready", "ready", "entity_ready", 0, "truth"),
        makeProjectionFact("proj.sealed", "sealed", "entity_sealed", 1, "boolean"),
        makeProjectionFact("proj.tier", "tier", "entity_tier", 1, "string")
      ],
      [
        makeFactRule("l2.derive.mass", "role", "crate", "entity_mass", 12.5),
        makeFactRule("l2.derive.ready", "label", "Cargo Alpha", "entity_ready", undefined, "true"),
        makeFactRule("l2.derive.sealed", "role", "crate", "entity_sealed", false),
        makeFactRule("l2.derive.tier", "role", "crate", "entity_tier", "priority")
      ]
    );

    const view: EnvironmentView = {
      settled: true,
      nodes: [
        {
          ref: "crate-1",
          attributes: { role: "crate", label: "Cargo Alpha" },
          actions: ["activate"]
        }
      ]
    };

    const { workingMemory, inferenceState, nodeId } = buildState([pack], view);
    const bindings = { target: { kind: "nodeId" as const, nodeId } };
    const select = { targetVar: "target" };

    expect(
      resolveFieldValueForCandidate("mass", bindings, nodeId, select, inferenceState, workingMemory)
    ).toBe(12.5);
    expect(
      resolveFieldValueForCandidate("ready", bindings, nodeId, select, inferenceState, workingMemory)
    ).toBe(true);
    expect(
      resolveFieldValueForCandidate("sealed", bindings, nodeId, select, inferenceState, workingMemory)
    ).toBe(false);
    expect(
      resolveFieldValueForCandidate("tier", bindings, nodeId, select, inferenceState, workingMemory)
    ).toBe("priority");

    expect(
      evaluateGoalConstraintsForCandidate(
        [
          { field: "mass", operator: "lte", value: { kind: "literal", value: 15 } },
          { field: "ready", operator: "eq", value: { kind: "literal", value: true } },
          { field: "sealed", operator: "eq", value: { kind: "literal", value: false } },
          { field: "tier", operator: "eq", value: { kind: "literal", value: "priority" } }
        ],
        select,
        bindings,
        nodeId,
        inferenceState,
        workingMemory,
        {}
      )
    ).toEqual({ passed: true });

    const failed = evaluateGoalConstraintsForCandidate(
      [{ field: "mass", operator: "lt", value: { kind: "literal", value: 10 } }],
      select,
      bindings,
      nodeId,
      inferenceState,
      workingMemory,
      {}
    );
    expect(failed.passed).toBe(false);
    expect(failed.detail).toContain("mass (12.5) lt 10");
  });

  it("preserves default L1 projections for available and price without explicit field_projection facts", () => {
    expect(DEFAULT_FIELD_PROJECTIONS.get("available")).toEqual({
      fieldName: "available",
      derivedPredicate: "item_available",
      argIndex: 0,
      mode: "truth_or_phrase"
    });
    expect(DEFAULT_FIELD_PROJECTIONS.get("price")).toEqual({
      fieldName: "price",
      derivedPredicate: "container_price",
      argIndex: 1,
      mode: "number"
    });

    const pack = makePack("test.constraints.defaults", "l2_environment", [], [
      makeFactRule("l2.derive.container-price", "role", "listing", "container_price", 42),
      makeFactRule("l2.derive.unavailable", "status", "depleted", "item_available", undefined, "false")
    ]);
    const view: EnvironmentView = {
      settled: true,
      nodes: [
        {
          ref: "item-1",
          attributes: { role: "listing", status: "depleted" },
          actions: ["activate"]
        }
      ]
    };

    const { workingMemory, inferenceState, nodeId } = buildState([pack], view);
    const bindings = { item: { kind: "nodeId" as const, nodeId } };

    expect(
      resolveFieldValueForCandidate("price", bindings, nodeId, undefined, inferenceState, workingMemory)
    ).toBe(42);
    expect(
      resolveFieldValueForCandidate(
        "available",
        bindings,
        nodeId,
        undefined,
        inferenceState,
        workingMemory
      )
    ).toBe(false);
  });

  it("honors declarative overrides and higher-layer precedence over default projections", () => {
    const l2Pack = makePack("test.constraints.l2", "l2_environment", [
      makeProjectionFact("proj.l2.price", "price", "base_tariff", 1, "number", "l2_environment")
    ]);
    const l25Pack = makePack("test.constraints.l25", "l2_5_workspace", [
      makeProjectionFact("proj.l25.price", "price", "workspace_tariff", 1, "number", "l2_5_workspace")
    ]);

    const view: EnvironmentView = {
      settled: true,
      nodes: [
        {
          ref: "slot-1",
          attributes: { role: "slot" },
          actions: ["activate"]
        }
      ]
    };

    const { workingMemory, inferenceState, nodeId } = buildState([l2Pack, l25Pack], view, (id) => [
      {
        id: "fact.base",
        predicate: "base_tariff",
        args: [
          { kind: "nodeId", nodeId: id },
          { kind: "literal", value: 99 }
        ],
        layer: "l2_environment",
        evidenceGrade: "validated"
      },
      {
        id: "fact.workspace",
        predicate: "workspace_tariff",
        args: [
          { kind: "nodeId", nodeId: id },
          { kind: "literal", value: 19 }
        ],
        layer: "l2_5_workspace",
        evidenceGrade: "validated"
      }
    ]);

    const resolved = resolveFieldProjections("price", inferenceState);
    expect(resolved.map((spec) => spec.derivedPredicate).slice(0, 2)).toEqual(["workspace_tariff", "base_tariff"]);
    expect(
      resolveFieldValueForCandidate(
        "price",
        { item: { kind: "nodeId", nodeId } },
        nodeId,
        undefined,
        inferenceState,
        workingMemory
      )
    ).toBe(19);
  });
});
