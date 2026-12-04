// The wrap-up keeps the tools listed (t869), and a tool call it does not run
// is answered, never run.
//
// The check used to be against the tools the loop could run this iteration,
// not the ones it had offered, so a model that ignored the wrap-up's schema
// still had its call executed -- and spent a decision the wrap-up exists to
// keep for finishing (found by t173-B, `t173-b-core-tests.md`).
import { describe, expect, it, vi } from "vitest";
import { runAutomationStudioLlmEvidenceLoop } from "../../evidence-loop.ts";
import { automationStudioLlmEvidenceAnsweredRequestNote } from "../answered-request.ts";

const tools = [{ toolId: "inspect", description: "Collect bounded evidence.", inputSchema: { type: "object" } }];
type Shown = { toolId: string; value: Record<string, unknown> };

describe("a tool call in the wrap-up", () => {
  it("is not run, is answered with why, and the build can still finish", async () => {
    const executeTool = vi.fn(async ({ value }: { value: Record<string, unknown> }) => ({ page: String(value.page) }));
    const decide = vi.fn()
      .mockResolvedValueOnce({ kind: "tool_call", callId: "call.1", toolId: "inspect", input: { page: 1 } })
      // Three decisions left: the wrap-up, which runs no tool. Asked anyway.
      .mockResolvedValueOnce({ kind: "tool_call", callId: "call.2", toolId: "inspect", input: { page: 2 } })
      .mockResolvedValueOnce({ kind: "complete", result: { plan: true } });
    const result = await runAutomationStudioLlmEvidenceLoop({
      tools, decide, executeTool, completionSchema: { type: "object" },
      // Decisions left are counted from the tokens: no count of turns stands behind them (t1056).
      budget: { maxTotalTokens: 5_000, maxTokensPerDecision: 1_000 }
    });

    expect(result).toMatchObject({ ok: true, result: { plan: true } });
    expect(JSON.stringify(decide.mock.calls[1]![0].tools)).toBe(JSON.stringify(decide.mock.calls[0]![0].tools));
    // Only the call it was offered ran.
    expect(executeTool).toHaveBeenCalledTimes(1);
    expect(result.accounting.toolCalls).toBe(1);
    const answered = (decide.mock.calls[2]![0].evidence as Shown[]).find((entry) => entry.toolId === "core.request_check");
    expect(answered?.value).toMatchObject({ ok: false, code: "llm_evidence_loop.not_offered", toolId: "inspect", instruction: expect.stringContaining("no tool runs now") });
    expect(result.trace.find((row) => row.iteration === 2)).toMatchObject({ decision: "tool_call", resultCode: "llm_evidence_loop.not_offered" });
  });

  it("does not stop a rerun the model was offered as an amendment", async () => {
    // A rerun is an amendment, which the wrap-up does offer; it goes through
    // the tool path and must still run. Pinned so the refusal above cannot
    // quietly take it too.
    const executeTool = vi.fn(async () => ({ kind: "llm_evidence_tool_execution" as const, evidence: { ok: true }, effectApplied: true, draft: { actionId: "inspect", proposes: true } }));
    const decide = vi.fn()
      .mockResolvedValueOnce({ kind: "tool_call", callId: "call.1", toolId: "inspect", input: { page: 1 } })
      .mockResolvedValueOnce({ kind: "amend_draft", amendments: [{ step: 1, change: "rerun", input: { page: 3 } }] })
      .mockResolvedValueOnce({ kind: "complete", result: { plan: true } });
    const result = await runAutomationStudioLlmEvidenceLoop({
      tools, decide, executeTool, completionSchema: { type: "object" },
      // Decisions left are counted from the tokens: no count of turns stands behind them (t1056).
      budget: { maxTotalTokens: 5_000, maxTokensPerDecision: 1_000 }
    });

    expect(result).toMatchObject({ ok: true });
    expect(executeTool).toHaveBeenCalledTimes(2);
  });
});

describe("calls in a row a wrap-up answers unrun", () => {
  const inspect = (page: number) => ({ kind: "tool_call", callId: `call.${page}`, toolId: "inspect", input: { page } });
  const amend = { kind: "amend_draft", amendments: [{ step: 1, change: "rerun", input: { page: 9 } }] };
  const waitsOf = async (decisions: unknown[], refusing = false) => {
    const waits: number[] = [];
    const decide = vi.fn();
    for (const decision of decisions) decide.mockResolvedValueOnce(decision);
    const result = await runAutomationStudioLlmEvidenceLoop({
      tools, decide, completionSchema: { type: "object" },
      executeTool: vi.fn(async () => ({ kind: "llm_evidence_tool_execution" as const, evidence: { ok: true }, effectApplied: true, draft: { actionId: "inspect", proposes: true } })),
      waitForProvider: async (ms: number) => { waits.push(ms); },
      ...(refusing ? { unusableDecisions: { stalled: () => new Error("stalled") } } : {}),
      // Every decision after the first is in the wrap-up, and the fourth is the last.
      budget: { maxTotalTokens: 5_000, maxTokensPerDecision: 1_000 }
    });
    return { waits, result };
  };

  it("t1131 finding 5: in the last decisions, are asked again at the schedule's pace, the first at once, and nothing is waited for once the budget ends the round", async () => {
    const { waits, result } = await waitsOf([inspect(1), inspect(2), inspect(3), inspect(4)]);
    expect(waits).toEqual([1_000]);
    expect(result).toMatchObject({ ok: false, code: "llm_evidence_loop.iteration_limit" });
  });

  it("t1131 finding 5: in the last decisions, are asked again with no wait where they were paid for, as is a decision refused for a reason it is told", async () => {
    const paid = (decision: Record<string, unknown>) => ({ ...decision, usage: { inputTokens: 10, outputTokens: 1, totalTokens: 11, estimatedCostUsd: 0.001 } });
    const { waits } = await waitsOf([inspect(1), inspect(2), inspect(3), inspect(4)].map(paid));
    expect(waits).toEqual([]);
    const notOffered = paid({ kind: "amend_draft", amendments: [{ step: 1, change: "rerun" }] });
    const refused = await waitsOf([notOffered, notOffered, notOffered, paid({ kind: "complete", result: { plan: true } })], true);
    expect(refused.waits).toEqual([]);
    expect(refused.result.trace.some((row) => row.decision === "unusable")).toBe(true);
  });

  it("t1131 finding 5: in the last decisions, keep no pace for a rerun the wrap-up runs", async () => {
    const { waits, result } = await waitsOf([inspect(1), amend, { kind: "complete", result: { plan: true } }]);
    expect(waits).toEqual([]);
    expect(result).toMatchObject({ ok: true });
  });
});

describe("the answered-request note of a wrap-up", () => {
  it("tells a draft wrap-up its tool is listed and did not run", () => {
    const said = String(automationStudioLlmEvidenceAnsweredRequestNote({ code: "llm_evidence_loop.not_offered", toolId: "inspect", answeredByCallId: "call.1", stepsWithoutProgress: 1 }).instruction);
    expect(said).toBe("The build is in its last decisions, so no tool runs now: this tool is still listed, but this call was not run. Complete from your draft, or amend it and complete.");
    expect(said).not.toContain("undoes");
  });
});
