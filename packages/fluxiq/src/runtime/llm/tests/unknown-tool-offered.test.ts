// After a tool that was not offered the model is told every offered id while they fit the model-view allowance (t1131).
import { describe, expect, it } from "vitest";
import { automationStudioLlmUnusableDecisionFeedback } from "../unusable-decision.ts";

const told = (offered: readonly string[]): string => String(automationStudioLlmUnusableDecisionFeedback({ issueCodes: ["llm_evidence_loop.unknown_tool_refused"], stepsWithoutProgress: 1, unknownTool: { toolId: "demo.missing", offered } }).instruction);

describe("the offered tools a refused tool call is told", () => {
  it("are every one, past the forty once told", () => {
    const said = told(Array.from({ length: 120 }, (_, index) => `demo.tool_${index}`));
    expect(said).toContain('"demo.tool_0"');
    expect(said).toContain('"demo.tool_119"');
    expect(said).not.toContain("more in the decision schema");
  });

  it("past the allowance are the first that fit, and how many more the decision schema lists", () => {
    const said = told(Array.from({ length: 10_000 }, (_, index) => `demo.a_tool_with_a_long_name_${index}`));
    const listed = said.match(/"demo\.a_tool_with_a_long_name_\d+"/gu)!.length;
    expect(listed).toBeGreaterThan(120);
    expect(said).toContain(`and ${10_000 - listed} more in the decision schema`);
  });
});
