// A completion carries the task's processing declaration (t1144): the member the decision schema offers and the parser reads.
import { describe, expect, it } from "vitest";
import { automationStudioLlmEvidenceParseDecision, buildAutomationStudioLlmEvidenceLoopDecisionSchema } from "../../../evidence-loop-decision.ts";

type Variant = { required: string[]; properties: Record<string, unknown> };
const completeVariant = (processing?: "required" | "optional"): Variant => {
  const schema = buildAutomationStudioLlmEvidenceLoopDecisionSchema([], { type: "object" }, true, false, false, [], processing) as { oneOf: Variant[] };
  return schema.oneOf[0]!;
};

describe("the complete variant's processing member", () => {
  it("(c) is required while the attempt holds no declaration, optional once it holds one, and absent for a loop that has none", () => {
    expect(completeVariant("required").required).toEqual(["kind", "result", "processing"]);
    expect(completeVariant("optional").required).toEqual(["kind", "result"]);
    expect(completeVariant("optional").properties.processing).toEqual(completeVariant("required").properties.processing);
    expect(completeVariant().properties.processing).toBeUndefined();
  });

  it("says in generic words what it is for", () => {
    const text = JSON.stringify(completeVariant("required").properties.processing);
    expect(text).toContain("null when the task asks for acts only and no data");
    expect(text).not.toMatch(/page|site|browser|click|url/iu);
  });

  it("is read from a completion, and a completion without one is read as before", () => {
    const processing = { process: null, why: "Acts only." };
    expect(automationStudioLlmEvidenceParseDecision({ kind: "complete", result: { summary: "x" }, processing })).toEqual({ kind: "complete", result: { summary: "x" }, processing });
    expect(automationStudioLlmEvidenceParseDecision({ kind: "complete", result: { summary: "x" } })).toEqual({ kind: "complete", result: { summary: "x" } });
    expect(automationStudioLlmEvidenceParseDecision({ kind: "complete", result: { summary: "x" }, processing: "no" })).toBeUndefined();
  });
});
