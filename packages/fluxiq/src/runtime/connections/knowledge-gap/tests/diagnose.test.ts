import { describe, expect, it } from "vitest";
import { knowledgeGapSchema } from "@fluxiq/contracts/connections";
import type { GoalSpec, ViewStateDiff } from "@fluxiq/contracts/connections";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { runStratifiedInference } from "../../inference/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { diagnoseKnowledgeGap } from "../index.ts";
import {
  buildMinimalProofTree,
  buildScreenGoal,
  createProbeTestEnvironment,
  ingestWithGrounding
} from "./probe-fixture.ts";

describe("knowledge-gap diagnosis", () => {
  it("accurately classifies all 5 open-world KnowledgeGapKind values and validates against knowledgeGapSchema", () => {
    const env = createProbeTestEnvironment();
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0], env);
    const view: EnvironmentView = {
      settled: true,
      context: { screen: "workspace_home" },
      nodes: [
        {
          ref: "r-card",
          attributes: { role: "item", label: "Archive Summary", status: "ready" },
          actions: ["unannotated_activate", "inspect_node"]
        }
      ]
    };
    const wm = ingestWithGrounding(env, view, 2);
    const inferenceState = runStratifiedInference({ kb, workingMemory: wm });
    const baseGoal = buildScreenGoal("goal-archive", "archive_complete");

    // 1. missing_entity_grounding
    const groundingProof = buildMinimalProofTree(wm.snapshotId, 2, [
      {
        ruleId: "rule-find-item",
        ruleKind: "transition",
        layer: "l2_environment",
        evidenceGrade: "validated",
        reason: "precondition_unknown",
        failedConditions: [
          {
            atom: {
              predicate: "phrase_concept",
              args: [
                { kind: "variable", name: "n" },
                { kind: "literal", value: "checkout_submit" }
              ]
            }
          }
        ]
      }
    ]);
    const groundingGap = diagnoseKnowledgeGap({
      goal: baseGoal,
      workingMemory: wm,
      inferenceState,
      proofTree: groundingProof,
      environment: env
    });
    expect(groundingGap.kind).toBe("missing_entity_grounding");
    expect(groundingGap.recoverableBySafeProbe).toBe(true);
    expect(() => knowledgeGapSchema.parse(groundingGap)).not.toThrow();

    // 2. unknown_action_effect
    const unknownEffectGap = diagnoseKnowledgeGap({
      goal: baseGoal,
      workingMemory: wm,
      inferenceState,
      environment: env,
      actionAttempted: { action: "inspect_node" }
    });
    expect(unknownEffectGap.kind).toBe("unknown_action_effect");
    expect(() => knowledgeGapSchema.parse(unknownEffectGap)).not.toThrow();

    // 3. unexpected_transition
    const unexpectedDiff: ViewStateDiff = {
      beforeSnapshotId: "snap_1_prev",
      afterSnapshotId: wm.snapshotId,
      nodesAdded: ["n_gate_banner"],
      nodesRemoved: [],
      attrsChanged: [],
      contextChanged: [
        { field: "screen", previousValue: "portal_lobby", nextValue: "auth_verification" }
      ],
      actionId: "unannotated_activate"
    };
    const unexpectedGap = diagnoseKnowledgeGap({
      goal: baseGoal,
      workingMemory: wm,
      inferenceState,
      unexpectedDiff,
      environment: env
    });
    expect(unexpectedGap.kind).toBe("unexpected_transition");
    expect(unexpectedGap.observedDiff).toEqual(unexpectedDiff);
    expect(() => knowledgeGapSchema.parse(unexpectedGap)).not.toThrow();

    // 4. precondition_blocked
    const blockedProof = buildMinimalProofTree(wm.snapshotId, 2, [
      {
        ruleId: "rule-restricted-commit",
        ruleKind: "transition",
        layer: "l2_environment",
        evidenceGrade: "validated",
        reason: "blocked_by_safety",
        detail: "Requires explicit authorization for lasting action."
      }
    ]);
    const blockedGap = diagnoseKnowledgeGap({
      goal: baseGoal,
      workingMemory: wm,
      inferenceState,
      proofTree: blockedProof,
      environment: env
    });
    expect(blockedGap.kind).toBe("precondition_blocked");
    expect(() => knowledgeGapSchema.parse(blockedGap)).not.toThrow();

    // 5. missing_decomposition (no unmodeled explorable actions, no runner-ups)
    const noExplorableView: EnvironmentView = {
      settled: true,
      context: { screen: "workspace_home" },
      nodes: [
        {
          ref: "r-card-static",
          attributes: { role: "item", label: "Static Card", status: "ready" },
          actions: ["unannotated_activate"]
        }
      ]
    };
    const noExplorableWm = ingestWithGrounding(env, noExplorableView, 3);
    const noExplorableInference = runStratifiedInference({ kb, workingMemory: noExplorableWm });
    const sequenceGoal: GoalSpec = {
      id: "goal-multi-stage",
      kind: "sequence",
      steps: [baseGoal]
    };
    const missingDecompGap = diagnoseKnowledgeGap({
      goal: sequenceGoal,
      workingMemory: noExplorableWm,
      inferenceState: noExplorableInference,
      environment: env
    });
    expect(missingDecompGap.kind).toBe("missing_decomposition");
    expect(missingDecompGap.recoverableBySafeProbe).toBe(false);
    expect(() => knowledgeGapSchema.parse(missingDecompGap)).not.toThrow();
  });

  it("classifies missing parsed_currency in both runner-up conditions and goal predicates as missing_entity_grounding", () => {
    const env = createProbeTestEnvironment();
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0], env);
    const view: EnvironmentView = {
      settled: true,
      context: { screen: "catalog_view" },
      nodes: [
        {
          ref: "r-item",
          attributes: { role: "item", label: "Unpriced Item", status: "ready" },
          actions: ["unannotated_activate"]
        }
      ]
    };
    const wm = ingestWithGrounding(env, view, 1);
    const inferenceState = runStratifiedInference({ kb, workingMemory: wm });
    const baseGoal = buildScreenGoal("goal-price-check", "price_verified");

    const runnerUpProof = buildMinimalProofTree(wm.snapshotId, 1, [
      {
        ruleId: "rule-check-currency",
        ruleKind: "transition",
        layer: "l2_environment",
        evidenceGrade: "validated",
        reason: "precondition_unknown",
        failedConditions: [
          {
            atom: {
              predicate: "parsed_currency",
              args: [
                { kind: "variable", name: "n" },
                { kind: "variable", name: "amount" },
                { kind: "literal", value: "USD" }
              ]
            }
          }
        ]
      }
    ]);

    const runnerUpGap = diagnoseKnowledgeGap({
      goal: baseGoal,
      workingMemory: wm,
      inferenceState,
      proofTree: runnerUpProof,
      environment: env
    });
    expect(runnerUpGap.kind).toBe("missing_entity_grounding");
    expect(() => knowledgeGapSchema.parse(runnerUpGap)).not.toThrow();

    const currencyGoal: GoalSpec = {
      id: "goal-currency-fact",
      kind: "achieve_facts",
      facts: [
        {
          atom: {
            predicate: "parsed_currency",
            args: [
              { kind: "variable", name: "n" },
              { kind: "variable", name: "amount" },
              { kind: "literal", value: "USD" }
            ]
          }
        }
      ]
    };
    const directGoalGap = diagnoseKnowledgeGap({
      goal: currencyGoal,
      workingMemory: wm,
      inferenceState,
      environment: env
    });
    expect(directGoalGap.kind).toBe("missing_entity_grounding");
    expect(() => knowledgeGapSchema.parse(directGoalGap)).not.toThrow();
  });
});
