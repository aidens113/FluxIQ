import { describe, expect, it } from "vitest";
import { automationStudioFlowDraftFlowSignature, type AutomationStudioFlowDraftStep } from "../../../../../../runtime/flow-authoring/draft/index.ts";
import { automationStudioLlmLoopAttemptRecord, automationStudioLlmLoopsCaught } from "../../../../../../runtime/llm/index.ts";
import { automationStudioAnswerFirstOfflineFailedUnchanged } from "../index.ts";

const step = (position: number, target = `target.${position}`): AutomationStudioFlowDraftStep => ({
  position,
  id: `s${position}`,
  iteration: position,
  actionId: "example.press",
  toolId: "core.run_node",
  input: { node: "example.press", parameters: { target }, consequences: [] },
  ranWith: { node: "example.press", parameters: { target }, consequences: [] },
  effect: "mutate",
  effectApplied: true,
  disposition: "kept",
  proposes: true
});

describe("refusing completion on the same unedited offline-failing draft", () => {
  const makeRun = (steps: AutomationStudioFlowDraftStep[], failingSignature: string) => ({
    steps,
    offlineFailedDraft: { signature: failingSignature, failingSummary: "step 2 (example.press) [Next]" },
    completion: { state: { refusedAgain: 0 } },
    decidedAt: 4,
    tried: automationStudioLlmLoopAttemptRecord(),
    loopsCaught: automationStudioLlmLoopsCaught([]),
    refusalEndedRound: false,
    askPerson: false,
    stuck: undefined
  }) as unknown as Parameters<typeof automationStudioAnswerFirstOfflineFailedUnchanged>[0]["run"];

  it("refuses complete immediately with step summary before judge runs, and stops refusing once draft changes or finishWithBest is set", () => {
    const steps = [step(1, "Search"), step(2, "Next")];
    const sig = automationStudioFlowDraftFlowSignature(steps);
    const run = makeRun(steps, sig);
    const refusals = new WeakMap<object, string>();

    const first = automationStudioAnswerFirstOfflineFailedUnchanged({
      run,
      evidenceKey: "ev.1",
      declaredRefusals: refusals,
      resultHolds: () => ({ rows: 0 }),
      sentAgain: () => "Sent again.",
      say: () => undefined
    });
    expect(first).toMatchObject({ ok: false, issueCodes: ["answer_first.offline_failed_unchanged"] });
    expect((first as { feedback?: { said?: string } })?.feedback?.said).toContain("step 2 (example.press) [Next]");
    expect((first as { feedback?: { said?: string } })?.feedback?.said).toContain("amend_draft");

    // Repeated call on same evidence climbs refusal ladder:
    const second = automationStudioAnswerFirstOfflineFailedUnchanged({
      run,
      evidenceKey: "ev.1",
      declaredRefusals: refusals,
      resultHolds: () => ({ rows: 0 }),
      sentAgain: () => "Sent again.",
      say: () => undefined
    });
    expect(second).toMatchObject({ ok: false, issueCodes: ["answer_first.offline_failed_unchanged"] });
    expect(run.completion.state.refusedAgain).toBe(1);

    // Explicit finishWithBest does NOT bypass the unchanged guard when the draft still matches offlineFailedDraft:
    const best = automationStudioAnswerFirstOfflineFailedUnchanged({
      run,
      evidenceKey: "ev.best",
      declaredRefusals: refusals,
      finishWithBest: true,
      resultHolds: () => ({ rows: 0 }),
      sentAgain: () => "Sent again.",
      say: () => undefined
    });
    expect(best).toMatchObject({ ok: false, issueCodes: ["answer_first.offline_failed_unchanged"] });
    // Repeating on the same evidenceKey climbs the refusal ladder and ends the round:
    expect(automationStudioAnswerFirstOfflineFailedUnchanged({
      run,
      evidenceKey: "ev.best",
      declaredRefusals: refusals,
      finishWithBest: true,
      resultHolds: () => ({ rows: 0 }),
      sentAgain: () => "Sent again.",
      say: () => undefined
    })).toEqual({ ok: true });
    expect(run.refusalEndedRound).toBe(true);

    // Editing the draft (dropping/fixing step 2) changes the signature and allows complete:
    run.steps = [step(1, "Search")];
    expect(automationStudioAnswerFirstOfflineFailedUnchanged({
      run,
      evidenceKey: "ev.2",
      declaredRefusals: refusals,
      resultHolds: () => ({ rows: 0 }),
      sentAgain: () => "Sent again.",
      say: () => undefined
    })).toBeUndefined();
  });
});
