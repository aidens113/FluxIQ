import { describe, expect, it, vi } from "vitest";
import type { JsonObject } from "../../../../../core/index.ts";
import { runAutomationStudioLlmEvidenceLoop } from "../../../index.ts";
import { automationStudioLlmEvidenceRepeatGuard } from "../../outcomes.ts";
import { automationStudioLlmLoopAttemptRecord, automationStudioLlmLoopDetector } from "../index.ts";

type Shown = ReadonlyArray<{ toolId: string; value: JsonObject }>;
const shownAt = (decide: ReturnType<typeof vi.fn>, index: number): Shown => (decide.mock.calls[index]![0] as { evidence: Shown }).evidence;
const noteAt = (decide: ReturnType<typeof vi.fn>, index: number, toolId: string): JsonObject | undefined => shownAt(decide, index).find((entry) => entry.toolId === toolId)?.value;

describe("progressive view growth on non-lasting advance actions (Wave 5 Social Feed)", () => {
  it("allows repeated non-lasting act calls in evidence loop while viewLines keeps adding unseen lines, then trips once growth stops", async () => {
    let stepNum = 0;
    const decide = vi.fn(async () => {
      stepNum += 1;
      if (stepNum <= 7) {
        return {
          kind: "tool_call" as const,
          callId: `advance.${stepNum}`,
          toolId: "press",
          input: { target: "feed-container", direction: "down" },
          act: "a1"
        };
      }
      return { kind: "complete" as const, result: { done: true } };
    });
    const visibleLines = [
      "[n101] Post 1: Hello",
      "[n102] Post 2: Update",
      "[n103] Post 3: Launch",
      "[n104] Post 4: Notes",
      "[n105] Post 5: Demo",
      "[n106] Post 6: Wrap"
    ];
    let ranCount = 0;
    const executeTool = vi.fn(async () => {
      ranCount += 1;
      // First 5 advances reveal unseen feed lines; 6th+ repeat hits bottom (no new lines).
      const count = Math.min(ranCount + 1, visibleLines.length);
      const view = visibleLines.slice(0, count).join("\n");
      return {
        kind: "llm_evidence_tool_execution" as const,
        stateDigests: { before: "s1", after: "s1" },
        evidence: { ok: true, view },
        effectApplied: true,
        resultCode: "domain.action.succeeded",
        draft: { actionId: "domain.advance", effect: "mutate" as const, proposes: false }
      };
    });

    const result = await runAutomationStudioLlmEvidenceLoop({
      tools: [{ toolId: "press", description: "Press or advance control.", inputSchema: { type: "object" }, effect: "mutate", perCallEffect: true }],
      decide,
      executeTool,
      dryRun: false,
      propagateDecisionErrors: true
    });
    expect(result).toMatchObject({ ok: true });
    // Calls 1..5 grew the view (2 -> 3 -> 4 -> 5 -> 6 lines); call 6 hit bottom (no new lines) and call 7 was refused cleanly.
    expect(executeTool).toHaveBeenCalledTimes(6);
    expect(noteAt(decide, 5, "core.repeat_check")).toBeUndefined();
    expect(noteAt(decide, 5, "core.loop_check")).toBeUndefined();
    expect(noteAt(decide, 7, "core.repeat_check")).toMatchObject({ then: { outcome: "changed_nothing" } });
  });

  it("never triggers same_act or actRepeats when detector receives non-lasting advance calls with growing viewLines, until growth stops", () => {
    const detector = automationStudioLlmLoopDetector({ record: automationStudioLlmLoopAttemptRecord() });
    const baseInput = { target: "feed-container", direction: "down" };

    for (let index = 1; index <= 4; index += 1) {
      const lines = Array.from({ length: index * 2 }, (_, n) => `line-${n + 1}`);
      const ran = detector.ran({
        callId: `adv.${index}`,
        toolId: "press",
        input: baseInput,
        effect: "mutate",
        effectApplied: true,
        refused: false,
        stateBefore: `s${index}`,
        stateAfter: `s${index}`,
        lasting: true,
        explicitLasting: false,
        act: "a1",
        viewLines: lines,
        answer: `ans.${index}`
      });
      expect(ran.finding).toBeUndefined();
      expect(detector.actRepeats("press", baseInput, undefined, () => undefined)).toBeUndefined();
    }

    // Bottom reached: consecutive advances reveal zero unseen lines -> trips cleanly.
    const stagnate1 = detector.ran({
      callId: "adv.5",
      toolId: "press",
      input: baseInput,
      effect: "mutate",
      effectApplied: true,
      refused: false,
      stateBefore: "s4",
      stateAfter: "s4",
      lasting: true,
      explicitLasting: false,
      act: "a1",
      viewLines: ["line-1", "line-2", "line-3", "line-4", "line-5", "line-6", "line-7", "line-8"],
      answer: "ans.4"
    });
    expect(stagnate1.finding).toBeUndefined();

    const stagnate2 = detector.ran({
      callId: "adv.6",
      toolId: "press",
      input: baseInput,
      effect: "mutate",
      effectApplied: true,
      refused: false,
      stateBefore: "s4",
      stateAfter: "s4",
      lasting: true,
      explicitLasting: false,
      act: "a1",
      viewLines: ["line-1", "line-2", "line-3", "line-4", "line-5", "line-6", "line-7", "line-8"],
      answer: "ans.4"
    });
    expect(stagnate2.finding).toBeDefined();
    expect(detector.actRepeats("press", baseInput, undefined, () => undefined)).toMatchObject({ pattern: "same_act", repeats: 2 });
  });

  it("still trips same_act at 2 when explicitLasting is true even if viewLines grow", () => {
    const detector = automationStudioLlmLoopDetector({ record: automationStudioLlmLoopAttemptRecord() });
    const call1 = detector.ran({
      callId: "c1",
      toolId: "press",
      input: { target: "Submit", consequences: ["create_or_submit"] },
      effect: "mutate",
      effectApplied: true,
      refused: false,
      stateBefore: "s1",
      stateAfter: "s2",
      lasting: true,
      explicitLasting: true,
      act: "submit.item",
      viewLines: ["d1", "d2"],
      answer: "a1"
    });
    expect(call1.finding).toBeUndefined();

    const call2 = detector.ran({
      callId: "c2",
      toolId: "press",
      input: { target: "Submit", consequences: ["create_or_submit"] },
      effect: "mutate",
      effectApplied: true,
      refused: false,
      stateBefore: "s2",
      stateAfter: "s3",
      lasting: true,
      explicitLasting: true,
      act: "submit.item",
      viewLines: ["d1", "d2", "d3"],
      answer: "a2"
    });
    expect(call2.finding).toMatchObject({ pattern: "same_act", repeats: 2 });
  });

  it("never marks changed_nothing in repeatGuard while viewLines grows on unchanged state digest, and blocks once growth stops", () => {
    const guard = automationStudioLlmEvidenceRepeatGuard();
    const scrollInput = { node: "env.scroll", parameters: { direction: "down" } };
    guard.recorded({ callId: "s1", toolId: "core.run_node", input: scrollInput, stateBefore: "st", stateAfter: "st", effect: "mutate", proposes: false, effectApplied: true, refused: false, viewLines: ["a", "b"] });
    expect(guard.blocks("core.run_node", scrollInput, "st")).toBeUndefined();
    guard.recorded({ callId: "s2", toolId: "core.run_node", input: scrollInput, stateBefore: "st", stateAfter: "st", effect: "mutate", proposes: false, effectApplied: true, refused: false, viewLines: ["a", "b", "c", "d"] });
    expect(guard.blocks("core.run_node", scrollInput, "st")).toBeUndefined();
    guard.recorded({ callId: "s3", toolId: "core.run_node", input: scrollInput, stateBefore: "st", stateAfter: "st", effect: "mutate", proposes: false, effectApplied: true, refused: false, viewLines: ["a", "b", "c", "d"] });
    expect(guard.blocks("core.run_node", scrollInput, "st")?.outcome).toBe("changed_nothing");
  });
});
