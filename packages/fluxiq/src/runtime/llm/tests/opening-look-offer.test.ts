// A tool that carries the run's opening look is offered on every decision, from the first (t1147).
//
// The opening look is Core's own call of the tool, with an input only Core sends (`initialObservation.input`), and its
// answer is held as that request's answer. The loop used to hold the whole tool back until an action had run, as though
// any later call of it repeated the opening look. An environment's `core.show_more` is such a tool, and every call the
// model makes of it names a range the opening never asked for, so the model could not open a collapsed list before its
// first act; and since the tools head every provider request, the offer changing at the second decision discarded the
// whole prompt cache the first had written (live, 2026-12-04: about 17,000 tokens written twice per explored task). What
// still stops the model asking again is the duplicate-request check: the opening's own input is answered from memory.
import { describe, expect, it, vi } from "vitest";
import { runAutomationStudioLlmEvidenceLoop } from "../evidence-loop.ts";

const LOOK = {
  toolId: "look", description: "Show a range of what the opening look collapsed.", effect: "observe" as const, initialObservation: { input: {} },
  inputSchema: { type: "object", properties: { range: { type: "integer" } }, additionalProperties: false }
};
const ACT = { toolId: "act", description: "Change something.", inputSchema: { type: "object" }, effect: "mutate" as const };
const offeredAt = (decide: ReturnType<typeof vi.fn>, call: number): string[] => (decide.mock.calls[call]?.[0].tools as Array<{ toolId: string }>).map((tool) => tool.toolId);

describe("a tool carrying the opening look", () => {
  it("is offered from the first decision on, the same list every decision, and a new question of it runs before any act", async () => {
    const decide = vi.fn()
      .mockResolvedValueOnce({ kind: "tool_call", callId: "call.range", toolId: "look", input: { range: 1 } })
      .mockResolvedValueOnce({ kind: "tool_call", callId: "call.opening-again", toolId: "look", input: {} })
      .mockResolvedValueOnce({ kind: "tool_call", callId: "call.act", toolId: "act", input: { target: "one" } })
      .mockResolvedValueOnce({ kind: "complete", result: { ready: true } });
    const executeTool = vi.fn(async ({ toolId }: { callId: string; toolId: string }) => toolId === "act"
      ? { kind: "llm_evidence_tool_execution" as const, evidence: { ok: true }, effectApplied: true }
      : { shown: true });
    const result = await runAutomationStudioLlmEvidenceLoop({ tools: [LOOK, ACT], minToolCalls: 1, decide, executeTool });

    expect(result).toMatchObject({ ok: true, result: { ready: true } });
    const first = offeredAt(decide, 0);
    expect(first).toContain("look");
    for (let call = 1; call < decide.mock.calls.length; call += 1) expect(offeredAt(decide, call), `decision ${call + 1}`).toEqual(first);
    expect(JSON.stringify(decide.mock.calls[0]?.[0].decisionSchema)).toContain('"look"');
    // The range ran before any act; the opening's own input was answered from what the opening returned.
    expect(executeTool.mock.calls.map((call) => call[0].callId)).toEqual(["initial.look", "call.range", "call.act"]);
    expect(result.trace).toMatchObject([
      { iteration: 0, callId: "initial.look" },
      { iteration: 1, callId: "call.range" },
      { iteration: 2, toolId: "look", resultCode: "llm_evidence_loop.already_answered" },
      { iteration: 3, callId: "call.act" },
      { iteration: 4, decision: "complete" }
    ]);
  });
});
