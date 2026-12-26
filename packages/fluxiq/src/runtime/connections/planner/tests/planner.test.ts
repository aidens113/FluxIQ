import { describe, expect, it } from "vitest";
import {
  computeKnowledgePackDigest,
  contrastiveProofTreeSchema,
  knowledgeGapSchema,
  scoreBreakdownSchema
} from "@fluxiq/contracts/connections";
import type {
  GoalSpec,
  KnowledgePack,
  MethodRule,
  TransitionRule
} from "@fluxiq/contracts/connections";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { SHARED_BENCHMARK_ENVIRONMENT } from "../../benchmarks/index.ts";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { groundAttributeText } from "../../grounding/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { runStratifiedInference } from "../../inference/index.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";
import {
  buildActionKey,
  decideNextSymbolicStep,
  evaluateGoalSatisfaction,
  scoreCandidateRule
} from "../index.ts";

function makeProvenance(overrides: Partial<TransitionRule["provenance"]> = {}) {
  return {
    supportCount: 4,
    distinctContextCount: 2,
    logicalCounterexampleCount: 0,
    environmentFaultCount: 0,
    specificity: 2,
    recencyMs: 1_000,
    linguisticMatchStrength: 0.9,
    supportIds: ["obs-1"],
    logicalCounterexampleIds: [],
    source: "unit-test",
    ...overrides
  };
}

function makePack(rules: KnowledgePack["rules"]): KnowledgePack {
  const payload = {
    schemaVersion: "1.0.0" as const,
    id: "test.planner.l2",
    version: "0.1.0",
    name: "Test Planner Pack",
    layer: "l2_environment" as const,
    dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id],
    facts: [],
    lexicon: [],
    rules
  };
  return {
    ...payload,
    digest: computeKnowledgePackDigest(payload)
  };
}

function ingestView(kb: ReturnType<typeof compileKnowledgeBase>, view: EnvironmentView) {
  return ingestEnvironmentView({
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
}

describe("planner scoring, goal satisfaction, safety, cycles, and knowledge gaps", () => {
  it("scores candidate rules transparently across all 9 dimensions including calibrated reliability and ignores environment faults", () => {
    const cleanRule: TransitionRule = {
      kind: "transition",
      id: "l2.test.clean",
      layer: "l2_environment",
      evidenceGrade: "validated",
      provenance: makeProvenance({ environmentFaultCount: 0, logicalCounterexampleCount: 0 }),
      when: [],
      do: { action: "activate" },
      expect: [],
      safety: "reversible"
    };
    const faultyTransportRule: TransitionRule = {
      ...cleanRule,
      id: "l2.test.transport-faults",
      provenance: makeProvenance({ environmentFaultCount: 5, logicalCounterexampleCount: 0 })
    };
    const counterexampleRule: TransitionRule = {
      ...cleanRule,
      id: "l2.test.counterexample",
      provenance: makeProvenance({ environmentFaultCount: 0, logicalCounterexampleCount: 2 })
    };
    const balancedRule: TransitionRule = {
      ...cleanRule,
      id: "l2.test.balanced",
      provenance: makeProvenance({ supportCount: 3, logicalCounterexampleCount: 3 })
    };
    const highSupportCleanRule: TransitionRule = {
      ...cleanRule,
      id: "l2.test.high-support",
      provenance: makeProvenance({ supportCount: 30, logicalCounterexampleCount: 0 })
    };
    const zeroSupportCounterRule: TransitionRule = {
      ...cleanRule,
      id: "l2.test.zero-support-counter",
      provenance: makeProvenance({ supportCount: 0, logicalCounterexampleCount: 5 })
    };

    const cleanScore = scoreCandidateRule(cleanRule, { nowMs: 5_000 });
    const transportScore = scoreCandidateRule(faultyTransportRule, { nowMs: 5_000 });
    const counterScore = scoreCandidateRule(counterexampleRule, { nowMs: 5_000 });
    const balancedScore = scoreCandidateRule(balancedRule, { nowMs: 5_000 });
    const highSupportScore = scoreCandidateRule(highSupportCleanRule, { nowMs: 5_000 });
    const zeroSupportCounterScore = scoreCandidateRule(zeroSupportCounterRule, { nowMs: 5_000 });

    expect(() => scoreBreakdownSchema.parse(cleanScore)).not.toThrow();
    const dims = cleanScore.contributions.map((item) => item.dimension);
    expect(dims).toEqual([
      "layer",
      "evidenceGrade",
      "supportCount",
      "distinctContextCount",
      "specificity",
      "recencyMs",
      "linguisticMatchStrength",
      "logicalCounterexampleCount",
      "reliability"
    ]);

    const summed =
      Math.round(
        cleanScore.contributions.reduce((acc, item) => acc + item.contribution, 0) * 10_000
      ) / 10_000;
    expect(cleanScore.totalScore).toBe(summed);
    expect(transportScore.totalScore).toBe(cleanScore.totalScore);
    expect(counterScore.totalScore).toBeLessThan(cleanScore.totalScore);

    const rel = (score: typeof cleanScore) =>
      score.contributions.find((item) => item.dimension === "reliability")!;
    expect(rel(balancedScore).rawValue).toBe(0);
    expect(rel(balancedScore).contribution).toBe(0);
    expect(rel(highSupportScore).contribution).toBeGreaterThan(rel(cleanScore).contribution);
    expect(rel(cleanScore).contribution).toBeGreaterThan(rel(counterScore).contribution);
    expect(rel(zeroSupportCounterScore).contribution).toBeLessThan(0);
    expect(Math.abs(rel(highSupportScore).contribution)).toBeLessThanOrEqual(6);
    expect(Math.abs(rel(zeroSupportCounterScore).contribution)).toBeLessThanOrEqual(6);
    expect(rel(transportScore).contribution).toBe(rel(cleanScore).contribution);
  });

  it("evaluates achieve_facts, extract_data (with coverage.more), sequence, and any_of under K3", () => {
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0], SHARED_BENCHMARK_ENVIRONMENT);
    const view: EnvironmentView = {
      settled: true,
      context: { screen: "demo" },
      nodes: [
        {
          ref: "banner",
          attributes: { role: "banner", label: "Order Confirmed", status: "complete" }
        }
      ]
    };
    const wm = ingestView(kb, view);
    const inf = runStratifiedInference({ kb, workingMemory: wm });

    const achievedGoal: GoalSpec = {
      id: "g-order",
      kind: "achieve_facts",
      facts: [{ atom: { predicate: "workflow_status", args: [{ kind: "literal", value: "completed" }] } }]
    };
    expect(evaluateGoalSatisfaction(achievedGoal, inf, wm).truth).toBe("true");

    const extractGoal: GoalSpec = {
      id: "g-extract",
      kind: "extract_data",
      fields: ["id", "status"]
    };
    expect(
      evaluateGoalSatisfaction(extractGoal, inf, wm, [
        { rows: [{ id: "1", status: "open" }], coverage: { complete: true, more: true } }
      ]).truth
    ).toBe("unknown");
    expect(
      evaluateGoalSatisfaction(extractGoal, inf, wm, [
        { rows: [{ id: "1", status: "open" }], coverage: { complete: true, more: false } }
      ]).truth
    ).toBe("true");

    const anyOfGoal: GoalSpec = {
      id: "g-any",
      kind: "any_of",
      alternatives: [extractGoal, achievedGoal]
    };
    expect(evaluateGoalSatisfaction(anyOfGoal, inf, wm).truth).toBe("true");

    const seqGoal: GoalSpec = {
      id: "g-seq",
      kind: "sequence",
      steps: [extractGoal, achievedGoal]
    };
    const seqPending = evaluateGoalSatisfaction(seqGoal, inf, wm);
    expect(seqPending.truth).toBe("unknown");
    expect(seqPending.activeSubgoal?.id).toBe("g-extract");
  });

  it("enforces safety, needs_refinement/refuted skipping, cycle detection, MethodRule, and KnowledgeGap", () => {
    const needsRefineRule: TransitionRule = {
      kind: "transition",
      id: "l2.rule.needs-refine",
      layer: "l2_environment",
      evidenceGrade: "needs_refinement",
      provenance: makeProvenance({ supportCount: 20 }),
      when: [
        {
          atom: {
            predicate: "offers_action",
            args: [{ kind: "variable", name: "ctrl", valueType: "nodeId" }, { kind: "literal", value: "commit_order" }]
          }
        }
      ],
      do: { action: "commit_order", target: { kind: "variable", name: "ctrl", valueType: "nodeId" } },
      expect: [],
      safety: "lasting"
    };

    const commitRule: TransitionRule = {
      kind: "transition",
      id: "l2.rule.commit",
      layer: "l2_environment",
      evidenceGrade: "validated",
      provenance: makeProvenance(),
      when: [
        {
          atom: {
            predicate: "offers_action",
            args: [{ kind: "variable", name: "ctrl", valueType: "nodeId" }, { kind: "literal", value: "commit_order" }]
          }
        }
      ],
      do: { action: "commit_order", target: { kind: "variable", name: "ctrl", valueType: "nodeId" } },
      expect: [],
      safety: "lasting"
    };

    const methodChunk: MethodRule = {
      kind: "method",
      id: "l2.method.commit-chunk",
      layer: "l2_5_workspace",
      evidenceGrade: "promoted",
      provenance: makeProvenance({ supportCount: 8 }),
      goal: { predicate: "workflow_status", args: [{ kind: "literal", value: "completed" }] },
      when: [
        {
          atom: {
            predicate: "offers_action",
            args: [{ kind: "variable", name: "ctrl", valueType: "nodeId" }, { kind: "literal", value: "commit_order" }]
          }
        }
      ],
      steps: [
        {
          kind: "action",
          action: {
            action: "commit_order",
            target: { kind: "variable", name: "ctrl", valueType: "nodeId" }
          }
        }
      ],
      verify: [
        { atom: { predicate: "workflow_status", args: [{ kind: "literal", value: "completed" }] } }
      ],
      lineage: { derivedFromRules: ["l2.rule.commit"], derivedFromObservationIds: ["obs-0"] }
    };

    const pack = makePack([needsRefineRule, commitRule, methodChunk]);
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, pack], SHARED_BENCHMARK_ENVIRONMENT);

    const view: EnvironmentView = {
      settled: true,
      context: { screen: "checkout" },
      nodes: [
        {
          ref: "pay-btn",
          attributes: { role: "control", label: "Place Order" },
          actions: ["commit_order"]
        }
      ]
    };
    const wm = ingestView(kb, view);
    const inf = runStratifiedInference({ kb, workingMemory: wm });
    const goal: GoalSpec = {
      id: "finish-order",
      kind: "achieve_facts",
      facts: [{ atom: { predicate: "workflow_status", args: [{ kind: "literal", value: "completed" }] } }]
    };

    // 1. Lasting act wins with requiresPermission: true when allowLasting is false, method chunk outranks transition
    const decision = decideNextSymbolicStep({
      kb,
      workingMemory: wm,
      inferenceState: inf,
      goal,
      nowMs: 5_000,
      allowLasting: false,
      environment: SHARED_BENCHMARK_ENVIRONMENT
    });
    expect(decision.status).toBe("act");
    expect(decision.requiresPermission).toBe(true);
    expect(decision.proofTree.winner?.ruleId).toBe("l2.method.commit-chunk");
    expect(() => contrastiveProofTreeSchema.parse(decision.proofTree)).not.toThrow();
    expect(
      decision.proofTree.runnerUps.some(
        (ru) => ru.ruleId === "l2.rule.needs-refine" && ru.reason === "needs_refinement"
      )
    ).toBe(true);
    expect(
      decision.proofTree.runnerUps.some(
        (ru) => ru.ruleId === "l2.rule.commit" && ru.reason === "outranked"
      )
    ).toBe(true);

    // 2. Blocking lasting acts produces blocked_by_safety runner-ups and a valid KnowledgeGap
    const blocked = decideNextSymbolicStep({
      kb,
      workingMemory: wm,
      inferenceState: inf,
      goal,
      nowMs: 5_000,
      blockLasting: true,
      environment: SHARED_BENCHMARK_ENVIRONMENT
    });
    expect(blocked.status).toBe("knowledge_gap");
    expect(blocked.gap).toBeDefined();
    expect(() => knowledgeGapSchema.parse(blocked.gap)).not.toThrow();
    expect(
      blocked.proofTree.runnerUps.some((ru) => ru.reason === "blocked_by_safety")
    ).toBe(true);

    // 3. Cycle detection rejects already-attempted (stateSignature, goalId, actionKey)
    const targetNodeId = decision.action!.targetNodeId!;
    const cycleDecision = decideNextSymbolicStep({
      kb,
      workingMemory: wm,
      inferenceState: inf,
      goal,
      nowMs: 5_000,
      allowLasting: true,
      history: [
        {
          stepIndex: 0,
          stateSignature: wm.stateSignature,
          goalId: "finish-order",
          actionKey: buildActionKey("commit_order", targetNodeId, {}),
          action: "commit_order",
          targetNodeId
        }
      ],
      environment: SHARED_BENCHMARK_ENVIRONMENT
    });
    expect(cycleDecision.status).toBe("knowledge_gap");
    expect(cycleDecision.cycleDetected).toBe(true);
    expect(
      cycleDecision.proofTree.runnerUps.some((ru) => ru.reason === "cycle_detected")
    ).toBe(true);
  });
});
