// What a provider's evidence decision may carry on a tool call: the loop reads
// `add`, `act` and `place` strictly (`../../evidence-loop-decision.ts`), so the
// provider check must let each through and still refuse anything else.
// `place` is D phase 2: the places on the named route a step is on.

import { describe, expect, it } from "vitest";
import { parseAutomationStudioLlmProviderResult } from "../index.ts";

const decided = (decision: Record<string, unknown>) => parseAutomationStudioLlmProviderResult({
  response: { kind: "evidence_tool_decision", summary: "Press Friends.", decision: { kind: "tool_call", callId: "call.1", toolId: "press", input: { target: "t1" }, ...decision } }
}, "evidence_tool_decision");

describe("a provider's tool call", () => {
  it("carries the places on the named route its step is on", () => {
    const result = decided({ add: true, act: "a1", place: "r1,r2" });
    expect(result.diagnostics.map((diagnostic) => diagnostic.code)).not.toContain("llm_output.unexpected_field");
    expect(result.response).toMatchObject({ kind: "evidence_tool_decision", decision: { kind: "tool_call", place: "r1,r2" } });
  });

  it("is still refused with a field the loop does not read", () => {
    const result = decided({ place: "r1", waypoint: "r1" });
    expect(result.response).toBeUndefined();
    expect(result.diagnostics.map((diagnostic) => diagnostic.code)).toContain("llm_output.unexpected_field");
  });
});

describe("the existing summary envelope remains compatible", () => {
  it("keeps narration separate from action data without rewriting either on input", () => {
    const response = { kind: "evidence_tool_decision", summary: "I will check the other option — the first attempt failed.", decision: { kind: "tool_call", callId: "call.one", toolId: "synthetic.action", input: { text: "User value — preserved" } } };
    const original = structuredClone(response);
    const result = parseAutomationStudioLlmProviderResult({ response }, "evidence_tool_decision");
    expect(result.diagnostics).toEqual([]);
    expect(result.response).toEqual(response);
    expect(response).toEqual(original);
    expect(result.response?.summary).toBe(original.summary);
  });

  it("keeps the schema closed rather than introducing an extra narration field", () => {
    const result = parseAutomationStudioLlmProviderResult({ response: { kind: "diagnosis", summary: "The result still needs a correction.", say: "A conflicting second message.", diagnosis: { answersRequest: "no" } } }, "diagnosis");
    expect(result.response).toBeUndefined();
    expect(result.diagnostics.map((value) => value.code)).toContain("llm_output.unexpected_field");
  });

  it("accepts a legacy blank judge summary without discarding its structured verdict", () => {
    const result = parseAutomationStudioLlmProviderResult({ response: { kind: "diagnosis", summary: "", diagnosis: { answersRequest: "yes" } } }, "diagnosis");
    expect(result.response).toMatchObject({ kind: "diagnosis", summary: "", diagnosis: { answersRequest: "yes" } });
    expect(result.diagnostics.every((value) => value.severity !== "error")).toBe(true);
  });

  for (const response of [
    { kind: "runtime_patch", summary: "I will try the other path.", patches: [{ kind: "temporary_reroute", fromNodeId: "one", toNodeId: "two", reason: "The first path was unavailable." }], riskLevel: "low" },
    { kind: "no_repair", summary: "Only you can approve the next step.", reason: "person_required" }
  ] as const) {
    it(`keeps the existing summary on a ${response.kind} answer`, () => {
      const original = structuredClone(response);
      const result = parseAutomationStudioLlmProviderResult({ response }, "runtime_patch");
      expect(result.diagnostics).toEqual([]);
      expect(result.response).toEqual(original);
      expect(response).toEqual(original);
    });
  }
});
