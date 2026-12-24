import { describe, expect, it } from "vitest";
import { KNOWLEDGE_GAP_KINDS, knowledgeGapKindSchema, knowledgeGapSchema } from "../index.ts";

describe("gaps contracts", () => {
  it("validates all KnowledgeGap kinds and structured gap payloads", () => {
    for (const kind of KNOWLEDGE_GAP_KINDS) {
      expect(knowledgeGapKindSchema.parse(kind)).toBe(kind);
    }

    const gap = knowledgeGapSchema.parse({
      id: "gap-step-2",
      kind: "unexpected_transition",
      stepIndex: 2,
      snapshotId: "snap-2",
      detectedAtMs: 15_000,
      summary: "Activating target node opened an authentication gate instead of the summary view",
      goal: {
        predicate: "view_stage",
        args: [{ kind: "literal", value: "summary" }]
      },
      candidateRuleIds: ["rule.transition.advance"],
      candidateNodeIds: ["n14"],
      actionAttempted: {
        action: "activate",
        target: { kind: "nodeId", nodeId: "n14" }
      },
      observedDiff: {
        nodesAdded: ["n201", "n202"],
        nodesRemoved: ["n14"],
        attrsChanged: [],
        contextChanged: [
          { field: "stage", previousValue: "review", nextValue: "auth_gate" }
        ]
      },
      proofTreeId: "proof-step-2",
      recoverableBySafeProbe: false
    });

    expect(gap.kind).toBe("unexpected_transition");
    expect(gap.observedDiff?.contextChanged[0]?.nextValue).toBe("auth_gate");
  });
});
