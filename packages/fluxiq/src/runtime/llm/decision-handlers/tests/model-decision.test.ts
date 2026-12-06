// When the model answers core.loop_decision, both core.loop_check and
// core.repeat_check are superseded so the stale repeat warning does not remain
// active in the model's evidence window alongside its own decision.
import { describe, expect, it, vi } from "vitest";
import type { JsonObject } from "../../../../core/index.ts";
import { runAutomationStudioLlmEvidenceLoop, type AutomationStudioLlmEvidenceLoopInput } from "../../index.ts";

const tools = [{ toolId: "press", description: "Press a control.", inputSchema: { type: "object" }, effect: "mutate" as const, perCallEffect: true }];
const stalled = () => new Error("stalled");
type Shown = ReadonlyArray<{ toolId: string; value: JsonObject }>;
const noteAt = (decide: ReturnType<typeof vi.fn>, index: number, toolId: string): JsonObject | undefined =>
  (decide.mock.calls[index]![0] as { evidence: Shown }).evidence.filter((entry) => entry.toolId === toolId).at(-1)?.value;

const press = (index: number) => ({ kind: "tool_call", callId: `press.${index}`, toolId: "press", input: { target: "Close", reason: `try ${index}` } });
const decided = (index: number, input: JsonObject) => ({ kind: "tool_call", callId: `decide.${index}`, toolId: "core.loop_decision", input });
const complete = { kind: "complete", result: { done: true } };

describe("recording a core.loop_decision", () => {
  it("supersedes active core.repeat_check entries as well as core.loop_check", async () => {
    const steps = [
      press(1),
      press(2),
      decided(3, { decision: "change_approach", approach: "try opening the menu first" }),
      press(4),
      decided(5, { decision: "continue", why: "menu is open now" }),
      complete,
    ];
    const decide = vi.fn(async () => steps[decide.mock.calls.length - 1] ?? complete);
    const executeTool = vi.fn(async () => ({
      kind: "llm_evidence_tool_execution",
      stateDigests: { before: "s1", after: "s1" },
      evidence: { ok: false, code: "target_unobserved" },
      effectApplied: false,
      resultCode: "view.action.rejected.target_covered",
      draft: { actionId: "view.press", effect: "mutate", proposes: true },
    }));

    await runAutomationStudioLlmEvidenceLoop({
      tools,
      decide,
      executeTool: executeTool as unknown as AutomationStudioLlmEvidenceLoopInput["executeTool"],
      maxIterations: 20,
      maxToolCalls: 20,
      dryRun: false,
      propagateDecisionErrors: true,
      unusableDecisions: { stalled },
    } as AutomationStudioLlmEvidenceLoopInput);

    expect(noteAt(decide, 2, "core.loop_check")).toBeDefined();
    expect(noteAt(decide, 4, "core.repeat_check")).toMatchObject({ code: "llm_evidence_loop.repeat_refused" });
    expect(noteAt(decide, 5, "core.loop_decision")).toMatchObject({ ok: true, code: "core.loop_decision.carried_out", decision: "continue" });
    expect(noteAt(decide, 5, "core.loop_check")).toBeUndefined();
    expect(noteAt(decide, 5, "core.repeat_check")).toBeUndefined();
  });

  it("refuses unprompted change_approach or continue when no repeat check is pending", async () => {
    const steps = [
      press(1),
      press(2),
      decided(3, { decision: "change_approach", approach: "try a different route" }),
      decided(4, { decision: "change_approach", approach: "still thinking out loud" }),
      decided(5, { decision: "continue", why: "unprompted continue" }),
      complete,
    ];
    const decide = vi.fn(async () => steps[decide.mock.calls.length - 1] ?? complete);
    const executeTool = vi.fn(async () => ({
      kind: "llm_evidence_tool_execution",
      stateDigests: { before: "s1", after: "s1" },
      evidence: { ok: false, code: "target_unobserved" },
      effectApplied: false,
      resultCode: "view.action.rejected.target_covered",
      draft: { actionId: "view.press", effect: "mutate", proposes: true },
    }));

    await runAutomationStudioLlmEvidenceLoop({
      tools,
      decide,
      executeTool: executeTool as unknown as AutomationStudioLlmEvidenceLoopInput["executeTool"],
      maxIterations: 20,
      maxToolCalls: 20,
      dryRun: false,
      propagateDecisionErrors: true,
      unusableDecisions: { stalled },
    } as AutomationStudioLlmEvidenceLoopInput);

    expect(noteAt(decide, 3, "core.loop_decision")).toMatchObject({ ok: true, code: "core.loop_decision.carried_out", decision: "change_approach" });
    expect(noteAt(decide, 4, "core.loop_decision")).toMatchObject({ ok: false, code: "core.loop_decision.not_requested" });
    expect(noteAt(decide, 5, "core.loop_decision")).toMatchObject({ ok: false, code: "core.loop_decision.not_requested" });
  });
});
