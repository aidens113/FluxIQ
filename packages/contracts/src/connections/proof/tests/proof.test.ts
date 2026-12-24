import { describe, expect, it } from "vitest";
import { RUNNER_UP_REASONS, contrastiveProofTreeSchema, runnerUpReasonSchema } from "../index.ts";

const sampleBreakdown = {
  formulaVersion: "connections.score.v1",
  layer: "l2_environment" as const,
  evidenceGrade: "validated" as const,
  totalScore: 91.2,
  tieBreakerId: "rule.transition.submit",
  contributions: [
    { dimension: "layer", rawValue: 2, weight: 25, contribution: 50 },
    { dimension: "specificity", rawValue: 4, weight: 10.3, contribution: 41.2 }
  ],
  provenance: {
    supportCount: 5,
    distinctContextCount: 3,
    logicalCounterexampleCount: 0,
    environmentFaultCount: 0,
    specificity: 4,
    recencyMs: 20_000,
    linguisticMatchStrength: 0.95,
    supportIds: ["obs-1"],
    logicalCounterexampleIds: []
  }
};

describe("proof contracts", () => {
  it("validates all contrastive runner-up reasons", () => {
    for (const reason of RUNNER_UP_REASONS) {
      expect(runnerUpReasonSchema.parse(reason)).toBe(reason);
    }
  });

  it("parses a complete ContrastiveProofTree with nested derivation and runner-ups", () => {
    const proof = contrastiveProofTreeSchema.parse({
      id: "proof-step-3",
      snapshotId: "snap-3",
      modelDigest: "0".repeat(64),
      stepIndex: 3,
      decidedAtMs: 30_000,
      goalId: "goal.complete_entry",
      winner: {
        ruleId: "rule.transition.submit",
        ruleKind: "transition",
        layer: "l2_environment",
        evidenceGrade: "validated",
        bindings: { target: { kind: "nodeId", nodeId: "n7" } },
        scoreBreakdown: sampleBreakdown,
        action: { action: "activate", target: { kind: "nodeId", nodeId: "n7" } }
      },
      scoreBreakdown: sampleBreakdown,
      derivation: [
        {
          id: "deriv-1",
          kind: "fact_rule",
          sourceId: "rule.fact.submittable",
          atom: { predicate: "submittable", args: [{ kind: "nodeId", nodeId: "n7" }] },
          truth: "true",
          layer: "l1_global",
          evidenceGrade: "validated",
          children: [
            {
              id: "deriv-1-1",
              kind: "observation",
              sourceId: "obs-7",
              atom: {
                predicate: "phrase_concept",
                args: [
                  { kind: "nodeId", nodeId: "n7" },
                  { kind: "literal", value: "confirm_action" }
                ]
              },
              truth: "true"
            }
          ]
        }
      ],
      runnerUps: [
        {
          ruleId: "rule.transition.alt",
          ruleKind: "transition",
          layer: "l1_global",
          evidenceGrade: "hypothesis",
          reason: "outranked",
          scoreBreakdown: { ...sampleBreakdown, totalScore: 40, tieBreakerId: "rule.transition.alt" }
        },
        {
          ruleId: "rule.transition.delete",
          ruleKind: "transition",
          layer: "l2_environment",
          evidenceGrade: "validated",
          reason: "blocked_by_safety",
          detail: "lasting action requires explicit permission"
        }
      ]
    });

    expect(proof.winner?.ruleId).toBe("rule.transition.submit");
    expect(proof.derivation[0]?.children).toHaveLength(1);
    expect(proof.runnerUps).toHaveLength(2);
  });
});
