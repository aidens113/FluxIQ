// No look budget (page-diff D4, D11: nothing is withdrawn, so nothing is counted). Seven finds with new queries on an
// unchanged page (`run-mv7t07hx-fe96a174`) were none of them a repeat, and every one of them ran.
import { describe, expect, it, vi } from "vitest";
import type { JsonObject } from "../../../../core/index.ts";
import type { AutomationStudioLlmEvidenceTool } from "../../evidence-loop/index.ts";
import { runAutomationStudioLlmEvidenceLoop } from "../../index.ts";

const tool = (toolId: string, effect: "observe" | "mutate"): AutomationStudioLlmEvidenceTool => ({ toolId, description: toolId, inputSchema: { type: "object", properties: {} }, effect });
const look = tool("find", "observe");
const note = tool("note.write", "observe");
const send = tool("note.send", "mutate");

/** An unchanged page: every look leaves it as it found it, with a new answer each time. */
function page() {
  return vi.fn(async ({ toolId, value }: { toolId: string; value: JsonObject }) => (toolId === "find"
    ? { kind: "llm_evidence_tool_execution", evidence: { found: `0 matches for "${String(value.query)}"` }, effectApplied: false, resultCode: "web.inspect.succeeded", stateDigests: { before: "s1", after: "s1" }, draft: { actionId: "web.find", effect: "observe", proposes: false } }
    : { kind: "llm_evidence_tool_execution", evidence: { ok: true, written: toolId }, effectApplied: false }));
}
type Shown = ReadonlyArray<{ callId: string; toolId: string; value: JsonObject }>;
const shownAt = (decide: { mock: { calls: unknown[][] } }, index: number): Shown => (decide.mock.calls[index]![0] as { evidence: Shown }).evidence;
const offeredAt = (decide: { mock: { calls: unknown[][] } }, index: number): string[] => (decide.mock.calls[index]![0] as { tools: Array<{ toolId: string }> }).tools.map((entry) => entry.toolId).filter((id: string) => id !== "core.loop_decision");
const find = (index: number) => ({ kind: "tool_call", callId: `find.${index}`, toolId: "find", input: { query: `query ${index}` } });

describe("looks in the evidence loop", () => {
  it("are never withdrawn: every look runs, the offered tools never change, and nothing is said of a budget", async () => {
    const decide = vi.fn()
      .mockResolvedValueOnce(find(1)).mockResolvedValueOnce(find(2)).mockResolvedValueOnce(find(3))
      .mockResolvedValueOnce({ kind: "tool_call", callId: "note.1", toolId: "note.write", input: {} })
      .mockResolvedValueOnce({ kind: "complete", result: { done: true } });
    const executeTool = page();
    await expect(runAutomationStudioLlmEvidenceLoop({
      tools: [look, note, send], decide, executeTool, dryRun: false, draft: false,
      unusableDecisions: { stalled: () => new Error("stalled") }
    })).resolves.toMatchObject({ ok: true });
    expect(executeTool.mock.calls.map(([call]) => call.toolId)).toEqual(["find", "find", "find", "note.write"]);
    for (const at of [0, 1, 2, 3, 4]) expect([...offeredAt(decide, at)].sort()).toEqual(["find", "note.send", "note.write"]);
    expect(shownAt(decide, 3).some((entry) => entry.toolId === "core.look_budget" || entry.toolId === "core.decision_check")).toBe(false);
  });
});
