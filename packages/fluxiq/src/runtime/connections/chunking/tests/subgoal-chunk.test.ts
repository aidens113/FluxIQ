import {
  knowledgePackSchema,
  type ContrastiveProofTree,
  type GoalSpec,
  type MethodRule
} from "@fluxiq/contracts/connections";
import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";
import { describe, expect, it } from "vitest";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";
import {
  compileHierarchicalSubgoalChunks,
  createChunkUtilityTracker,
  detectSubgoalBoundaries,
  expandMethodRuleDerivation,
  pruneDominatedChunks
} from "../index.ts";

const env = defineEnvironment({
  id: "synthetic-subgoal-env",
  title: "Subgoal Chunk Test Environment",
  runtime: "synthetic-subgoal-env",
  attributes: {
    role: { weight: 3, compare: "exact" },
    label: { weight: 2, compare: "text" },
    status: { state: true },
    apertureMm: { state: true }
  },
  identity: {
    idFrom: ["role", "label"],
    sameNodeAt: 0.7,
    ambiguousWithin: 0.1
  },
  actions: {
    step_action: {
      description: "Advance workflow state.",
      params: z.object({ target: environmentNodeId() }),
      returns: "view"
    }
  },
  guidance: { instructions: "Advance through subgoals cleanly." },
  words: { view: "state", node: "item" }
});

function makeProofTree(stepIndex: number, ruleId: string, nodeId: string): ContrastiveProofTree {
  const scoreBreakdown = {
    formulaVersion: "fluxiq.score.v1",
    layer: "l2_environment" as const,
    evidenceGrade: "validated" as const,
    totalScore: 1,
    tieBreakerId: ruleId,
    contributions: [],
    provenance: {
      supportCount: 2,
      distinctContextCount: 2,
      logicalCounterexampleCount: 0,
      environmentFaultCount: 0,
      specificity: 1,
      recencyMs: 1_000,
      linguisticMatchStrength: 1,
      supportIds: [ruleId],
      logicalCounterexampleIds: [],
      source: "test.subgoal_chunk"
    }
  };
  return {
    id: `proof_${String(stepIndex)}`,
    snapshotId: `snap_${String(stepIndex)}`,
    modelDigest: "digest_test",
    goalId: "goal-complete",
    stepIndex,
    decidedAtMs: (stepIndex + 1) * 1_000,
    winner: {
      ruleId,
      ruleKind: "transition",
      layer: "l2_environment",
      evidenceGrade: "validated",
      action: { action: "step_action", target: { kind: "nodeId", nodeId } },
      bindings: { target: { kind: "nodeId", nodeId } },
      scoreBreakdown
    },
    scoreBreakdown,
    derivation: [
      {
        id: `drv_${String(stepIndex)}`,
        kind: "transition_rule",
        sourceId: ruleId,
        atom: { predicate: "offers_action", args: [{ kind: "nodeId", nodeId }, { kind: "literal", value: "step_action" }] },
        truth: "true"
      }
    ],
    runnerUps: []
  };
}

function makeMethodChunk(id: string, goalPred: string, extraWhenCount: number): MethodRule {
  const when = [
    {
      atom: {
        predicate: "offers_action",
        args: [
          { kind: "variable" as const, name: "$t", valueType: "nodeId" },
          { kind: "literal" as const, value: "step_action" }
        ]
      },
      expectedTruth: "true" as const
    }
  ];
  for (let i = 0; i < extraWhenCount; i += 1) {
    when.push({
      atom: {
        predicate: "node_attr",
        args: [
          { kind: "variable", name: "$t", valueType: "nodeId" },
          { kind: "literal", value: "status" },
          { kind: "literal", value: `s_${String(i)}` }
        ]
      },
      expectedTruth: "true"
    });
  }
  return {
    kind: "method",
    id,
    layer: "l2_5_workspace",
    evidenceGrade: "validated",
    provenance: {
      supportCount: 2,
      distinctContextCount: 2,
      logicalCounterexampleCount: 0,
      environmentFaultCount: 0,
      specificity: when.length,
      recencyMs: 1_000,
      linguisticMatchStrength: 1,
      supportIds: [id],
      logicalCounterexampleIds: [],
      source: "test.pruner"
    },
    goal: { predicate: goalPred, args: [{ kind: "literal", value: "done" }] },
    when,
    steps: [
      {
        kind: "action",
        action: { action: "step_action", target: { kind: "variable", name: "$t", valueType: "nodeId" } }
      }
    ],
    verify: [{ atom: { predicate: goalPred, args: [{ kind: "literal", value: "done" }] }, expectedTruth: "true" }],
    lineage: { derivedFromRules: [], derivedFromObservationIds: [], createdAtMs: 1_000 },
    enabled: true
  };
}

describe("hierarchical subgoal Soar chunking & utility pruning", () => {
  it("segments traces at recovery, container, tolerance, and lifecycle boundaries with full lineage", () => {
    const wm0 = ingestEnvironmentView({
      environment: env,
      view: {
        settled: true,
        context: { screen: "s0" },
        nodes: [
          { ref: "item", attributes: { role: "control", label: "Item", status: "error", apertureMm: 30 }, actions: ["step_action"] }
        ]
      },
      viewSequence: 0,
      observedAtMs: 0
    });
    const wm1 = ingestEnvironmentView({
      environment: env,
      view: {
        settled: true,
        context: { screen: "s1" },
        nodes: [
          { ref: "item", attributes: { role: "control", label: "Item", status: "active", apertureMm: 20 }, actions: ["step_action"] }
        ]
      },
      previous: wm0,
      viewSequence: 1,
      observedAtMs: 1_000
    });
    const wm2 = ingestEnvironmentView({
      environment: env,
      view: {
        settled: true,
        context: { screen: "s2", dialog: "confirm_box" },
        nodes: [
          { ref: "dlg", attributes: { role: "dialog", label: "Confirm" } },
          { ref: "item", attributes: { role: "control", label: "Item", status: "active", apertureMm: 10 }, actions: ["step_action"] }
        ]
      },
      previous: wm1,
      viewSequence: 2,
      observedAtMs: 2_000
    });
    const wm3 = ingestEnvironmentView({
      environment: env,
      view: {
        settled: true,
        context: { screen: "s3", dialog: "confirm_box" },
        nodes: [
          { ref: "dlg", attributes: { role: "dialog", label: "Confirm" } },
          { ref: "item", attributes: { role: "control", label: "Item", status: "completed", apertureMm: 5 }, actions: ["step_action"] }
        ]
      },
      previous: wm2,
      viewSequence: 3,
      observedAtMs: 3_000
    });

    const nodeId0 = [...wm0.nodes.keys()][0]!;
    const nodeId1 = [...wm1.nodes.keys()][0]!;
    const nodeId2 = [...wm2.nodes.keys()].find((id) => wm2.resolveRef(id) === "item")!;

    const proofTrees = [
      makeProofTree(0, "r.recover", nodeId0),
      makeProofTree(1, "r.open_dialog", nodeId1),
      makeProofTree(2, "r.converge", nodeId2)
    ];

    const toleranceTargets = [{ nodeId: nodeId2, metric: "apertureMm", targetValue: 5, tolerance: 1 }];
    const boundaries = detectSubgoalBoundaries({
      proofTrees,
      workingMemories: [wm0, wm1, wm2, wm3],
      toleranceTargets
    });
    expect(boundaries.map((b) => b.kind)).toEqual([
      "recovery_completed",
      "container_boundary",
      "tolerance_reached"
    ]);

    const goal: GoalSpec = {
      id: "hierarchical-task",
      kind: "achieve_facts",
      facts: [
        {
          atom: { predicate: "task_done", args: [{ kind: "literal", value: true }] },
          expectedTruth: "true"
        }
      ]
    };

    const compiled = compileHierarchicalSubgoalChunks({
      goal,
      proofTrees,
      workingMemories: [wm0, wm1, wm2, wm3],
      toleranceTargets,
      chunkId: "chunk.test.root",
      createdAtMs: 3_000
    });

    expect(compiled.subChunks).toHaveLength(3);
    expect(compiled.rootChunk.steps).toHaveLength(3);
    expect(compiled.rootChunk.steps.every((step) => step.kind === "subgoal")).toBe(true);

    // Lineage preserves every sub-chunk ID and primitive rule ID and expands cleanly
    for (const sub of compiled.subChunks) {
      expect(compiled.rootChunk.lineage.derivedFromRules).toContain(sub.id);
    }
    expect(compiled.rootChunk.lineage.derivedFromRules).toContain("r.recover");
    expect(compiled.rootChunk.lineage.derivedFromRules).toContain("r.open_dialog");
    expect(compiled.rootChunk.lineage.derivedFromRules).toContain("r.converge");

    const kb = compileKnowledgeBase(
      [
        knowledgePackSchema.parse({
          schemaVersion: "1.0.0",
          id: "test.chunk.pack",
          version: "1.0.0",
          name: "Subgoal Chunk Test Pack",
          layer: "l2_5_workspace",
          facts: [],
          lexicon: [],
          rules: compiled.allChunks
        })
      ],
      env
    );
    const expanded = expandMethodRuleDerivation({ chunk: compiled.rootChunk, kb });
    expect(expanded.cycleGuardTriggered).toBe(false);
    expect(expanded.nestedMethodRules).toHaveLength(3);
    expect(expanded.steps.every((step) => step.kind === "subgoal")).toBe(true);
  });

  it("tracks per-chunk utility and prunes zero-utility and strictly dominated chunks", () => {
    const tracker = createChunkUtilityTracker();
    const optimal = makeMethodChunk("chunk.a.optimal", "goal_x", 0);
    const dominated = makeMethodChunk("chunk.b.dominated", "goal_x", 2);
    const zeroUtil = makeMethodChunk("chunk.c.zero", "goal_x", 0);
    const independent = makeMethodChunk("chunk.d.other", "goal_y", 0);
    const unfired = makeMethodChunk("chunk.e.unfired", "goal_z", 0);

    tracker.record({ chunkId: optimal.id, succeeded: true, savedEvaluations: 6, matchCostScore: 1, recordedAtMs: 100 });
    tracker.record({ chunkId: optimal.id, succeeded: true, savedEvaluations: 8, matchCostScore: 1, recordedAtMs: 200 });
    tracker.record({ chunkId: dominated.id, succeeded: true, savedEvaluations: 2, matchCostScore: 4, recordedAtMs: 150 });
    tracker.record({ chunkId: zeroUtil.id, succeeded: false, savedEvaluations: 0, matchCostScore: 2, recordedAtMs: 150 });
    tracker.record({ chunkId: independent.id, succeeded: true, savedEvaluations: 4, matchCostScore: 1, recordedAtMs: 180 });

    expect(tracker.get(optimal.id)?.avgSavedEvaluations).toBe(7);
    expect(tracker.get(optimal.id)?.fires).toBe(2);
    expect(tracker.get(optimal.id)?.successes).toBe(2);

    const prunedKeepUnfired = pruneDominatedChunks({
      chunks: [optimal, dominated, zeroUtil, independent, unfired],
      metrics: tracker.snapshot()
    });
    expect(prunedKeepUnfired.kept.map((c) => c.id)).toEqual([
      "chunk.a.optimal",
      "chunk.d.other",
      "chunk.e.unfired"
    ]);
    expect(prunedKeepUnfired.pruned.find((p) => p.chunkId === zeroUtil.id)?.reason).toBe("zero_utility");
    expect(prunedKeepUnfired.pruned.find((p) => p.chunkId === dominated.id)?.reason).toBe("dominated");
    expect(prunedKeepUnfired.pruned.find((p) => p.chunkId === dominated.id)?.dominatedByChunkId).toBe(optimal.id);

    const prunedDropUnfired = pruneDominatedChunks({
      chunks: [optimal, dominated, zeroUtil, independent, unfired],
      metrics: tracker.snapshot(),
      pruneUnfired: true
    });
    expect(prunedDropUnfired.kept.map((c) => c.id)).toEqual([
      "chunk.a.optimal",
      "chunk.d.other"
    ]);
  });
});
