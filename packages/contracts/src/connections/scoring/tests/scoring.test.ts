import { describe, expect, it } from "vitest";
import {
  EVIDENCE_GRADES,
  KNOWLEDGE_LAYERS,
  evidenceConfidenceScore,
  evidenceGradeSchema,
  knowledgeLayerSchema,
  ruleProvenanceSchema,
  scoreBreakdownSchema
} from "../index.ts";

describe("scoring contracts", () => {
  it("accepts all knowledge layers and evidence grades", () => {
    for (const layer of KNOWLEDGE_LAYERS) {
      expect(knowledgeLayerSchema.parse(layer)).toBe(layer);
    }
    for (const grade of EVIDENCE_GRADES) {
      expect(evidenceGradeSchema.parse(grade)).toBe(grade);
    }
    expect(knowledgeLayerSchema.safeParse("l4_unknown").success).toBe(false);
    expect(evidenceGradeSchema.safeParse("guessed").success).toBe(false);
  });

  it("maps every evidence grade to a bounded ordinal confidence score", () => {
    expect(EVIDENCE_GRADES.map(evidenceConfidenceScore)).toEqual([1, 0.7, 0.8, 0.9, 0.5, 0.4, 0.2, 0]);
  });

  it("validates provenance separating environment faults from logical counterexamples", () => {
    const provenance = ruleProvenanceSchema.parse({
      supportCount: 7,
      distinctContextCount: 3,
      logicalCounterexampleCount: 1,
      environmentFaultCount: 2,
      specificity: 4,
      recencyMs: 1_700_000_000_000,
      linguisticMatchStrength: 0.85,
      supportIds: ["obs-1", "obs-2"],
      logicalCounterexampleIds: ["cx-1"]
    });
    expect(provenance.environmentFaultCount).toBe(2);
    expect(provenance.logicalCounterexampleCount).toBe(1);

    expect(
      ruleProvenanceSchema.safeParse({
        ...provenance,
        linguisticMatchStrength: 1.5
      }).success
    ).toBe(false);
    expect(
      ruleProvenanceSchema.safeParse({
        ...provenance,
        supportCount: -1
      }).success
    ).toBe(false);
  });

  it("validates a transparent score breakdown", () => {
    const breakdown = scoreBreakdownSchema.parse({
      formulaVersion: "connections.score.v1",
      layer: "l2_5_workspace",
      evidenceGrade: "validated",
      totalScore: 84.5,
      tieBreakerId: "rule.checkout.confirm",
      contributions: [
        { dimension: "layer", rawValue: 3, weight: 20, contribution: 60 },
        { dimension: "supportCount", rawValue: 7, weight: 3.5, contribution: 24.5, note: "verified runs" }
      ],
      provenance: {
        supportCount: 7,
        distinctContextCount: 2,
        logicalCounterexampleCount: 0,
        environmentFaultCount: 0,
        specificity: 3,
        recencyMs: 5000,
        linguisticMatchStrength: 1,
        supportIds: ["run-1"],
        logicalCounterexampleIds: []
      }
    });
    expect(breakdown.contributions).toHaveLength(2);
    expect(breakdown.totalScore).toBe(84.5);
  });
});
