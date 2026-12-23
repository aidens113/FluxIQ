// Decision handlers under repeatPolicy thresholds: searching.ts scaling/0/off,
// refusal-run.ts, refused-repeat.ts (noProgress.stepped guard), and refused-again.ts.
import { describe, expect, it, vi } from "vitest";
import { automationStudioLlmEvidenceRefusedAgainEnds } from "../../evidence-loop/index.ts";
import {
  automationStudioLlmEvidenceRepeatGuard,
  automationStudioLlmLoopWatch,
  resolveAutomationStudioLlmRepeatPolicy,
  type AutomationStudioLlmRepeatPolicyInput
} from "../../repeat-guard/index.ts";
import { automationStudioLlmEvidenceRefusedOfAKind } from "../refusal-run.ts";
import { automationStudioLlmEvidenceRepeatStop } from "../refused-repeat.ts";
import { automationStudioLlmEvidenceSearchingWithoutActing, AUTOMATION_STUDIO_LLM_EVIDENCE_SEARCH_CHECK_TOOL_ID } from "../searching.ts";
import type { AutomationStudioLlmEvidenceDecisionHandlerContext } from "../types.ts";

function makeContext(policyInput?: AutomationStudioLlmRepeatPolicyInput) {
  const repeatPolicy = resolveAutomationStudioLlmRepeatPolicy(policyInput);
  const repeats = automationStudioLlmEvidenceRepeatGuard({ policy: repeatPolicy });
  const loops = automationStudioLlmLoopWatch({ policy: repeatPolicy });
  const stepped = vi.fn();
  const cleared = vi.fn();
  let refusals = 0;
  let lastKind = "";
  let lastIter = Number.NEGATIVE_INFINITY;
  const evidence: AutomationStudioLlmEvidenceDecisionHandlerContext["evidence"] = [];
  const signals: unknown[] = [];
  const context = {
    input: {
      draft: false,
      loopSignal: (signal: unknown) => {
        signals.push(signal);
        return "end" as const;
      }
    },
    repeats,
    repeatPolicy,
    loops,
    evidence,
    toolIds: new Set<string>(["core.run_node"]),
    trace: [],
    draftSteps: [],
    accounting: { iterations: 1, toolCalls: 0, evidenceBytes: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0, estimatedCostUsd: 0, elapsedMs: 0, budgetBreaches: 0 },
    noProgress: { stepped, cleared, steps: 0, outstanding: [], redirect: vi.fn(), shown: vi.fn(), answered: vi.fn(), answerRepeats: vi.fn(), completionRefused: vi.fn(), refusedAgain: vi.fn(), sameIssuesAgain: vi.fn(), restarted: vi.fn() },
    refusalRun: {
      refused(iteration: number, kind: string) {
        refusals = iteration === lastIter + 1 && kind === lastKind ? refusals + 1 : 1;
        lastIter = iteration;
        lastKind = kind;
        return refusals;
      }
    },
    accountEvidence: vi.fn(() => 0),
    recordRow: vi.fn(),
    loopOverdue: vi.fn(() => undefined)
  } as unknown as AutomationStudioLlmEvidenceDecisionHandlerContext;
  return { context, stepped, cleared, evidence, signals };
}

describe("decision-handlers under repeatPolicy", () => {
  it("scales searching.ts thresholds with noProgressWindow and disables under 0 or off", () => {
    // Relaxed (noProgressWindow: 24) scales noteAt to 10 and maxLooks to 16.
    const relaxed = makeContext({ mode: "relaxed" });
    for (let i = 1; i <= 9; i += 1) {
      relaxed.context.repeats.looked({ callId: `l${i}`, toolId: "inspect", input: { i } });
      automationStudioLlmEvidenceSearchingWithoutActing(relaxed.context, i);
    }
    expect(relaxed.evidence.some((e) => e.toolId === AUTOMATION_STUDIO_LLM_EVIDENCE_SEARCH_CHECK_TOOL_ID)).toBe(false);
    relaxed.context.repeats.looked({ callId: "l10", toolId: "inspect", input: { i: 10 } });
    automationStudioLlmEvidenceSearchingWithoutActing(relaxed.context, 10);
    const note = relaxed.evidence.find((e) => e.toolId === AUTOMATION_STUDIO_LLM_EVIDENCE_SEARCH_CHECK_TOOL_ID);
    expect(note?.value).toMatchObject({ looksInARow: 10, maxLooksInARow: 16 });

    // Disabled under noProgressWindow: 0 and mode: "off".
    for (const policy of [{ noProgressWindow: 0 }, { mode: "off" as const }]) {
      const ctx = makeContext(policy);
      for (let i = 1; i <= 20; i += 1) {
        ctx.context.repeats.looked({ callId: `l${i}`, toolId: "inspect", input: { i } });
        automationStudioLlmEvidenceSearchingWithoutActing(ctx.context, i);
      }
      expect(ctx.evidence).toHaveLength(0);
      expect(ctx.context.loops.tally().steered).toBe(0);
    }
  });

  it("returns early before calling noProgress.stepped() in repeatStop when off or refusalsBeforeChange is 0, and respects custom threshold", () => {
    for (const policy of [{ mode: "off" as const }, { refusalsBeforeChange: 0 }]) {
      const { context, stepped, signals } = makeContext(policy);
      expect(automationStudioLlmEvidenceRepeatStop(context, 10, undefined, 10)).toBeUndefined();
      expect(stepped).not.toHaveBeenCalled();
      expect(signals).toHaveLength(0);
    }

    const custom = makeContext({ refusalsBeforeChange: 2 });
    expect(automationStudioLlmEvidenceRepeatStop(custom.context, 1, undefined, 1)).toBeUndefined();
    expect(custom.stepped).toHaveBeenCalledTimes(1);
    const stopped = automationStudioLlmEvidenceRepeatStop(custom.context, 2, undefined, 2);
    expect(stopped).toBeDefined();
    expect(custom.signals).toHaveLength(1);
  });

  it("respects refusalsBeforeChange, 0, and off in refusal-run.ts and refused-again.ts", () => {
    for (const policy of [{ mode: "off" as const }, { refusalsBeforeChange: 0 }]) {
      const { context, evidence, signals } = makeContext(policy);
      for (let i = 1; i <= 6; i += 1) {
        expect(automationStudioLlmEvidenceRefusedOfAKind(context, i, "call:kiosk.fail", "llm_evidence_loop.repeat_refused")).toBeUndefined();
      }
      expect(evidence).toHaveLength(0);
      expect(signals).toHaveLength(0);

      const caught = vi.fn();
      const raise = vi.fn(() => "end" as const);
      expect(automationStudioLlmEvidenceRefusedAgainEnds(context, 1, 10, { caught, raise })).toBe(false);
      expect(caught).not.toHaveBeenCalled();
    }

    const custom = makeContext({ refusalsBeforeChange: 4 });
    for (let i = 1; i <= 2; i += 1) {
      expect(automationStudioLlmEvidenceRefusedOfAKind(custom.context, i, "call:kiosk.fail", "llm_evidence_loop.repeat_refused")).toBeUndefined();
    }
    expect(custom.evidence).toHaveLength(0);
    // At threshold - 1 (3), emits warning note.
    expect(automationStudioLlmEvidenceRefusedOfAKind(custom.context, 3, "call:kiosk.fail", "llm_evidence_loop.repeat_refused")).toBeUndefined();
    expect(custom.evidence.some((e) => e.toolId === "core.refusal_run")).toBe(true);

    // refused-again.ts waits until custom refusalsBeforeChange (4).
    const caught = vi.fn();
    const raise = vi.fn(() => "end" as const);
    expect(automationStudioLlmEvidenceRefusedAgainEnds(custom.context, 1, 3, { caught, raise })).toBe(false);
    expect(caught).not.toHaveBeenCalled();
    automationStudioLlmEvidenceRefusedAgainEnds(custom.context, 2, 4, { caught, raise });
    expect(caught).toHaveBeenCalledTimes(1);
  });
});
