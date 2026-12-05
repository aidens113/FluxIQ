// A recording's answer where its client left and came back and the recording holds nothing of what it showed then
// (t1142): not covered from there, in words of its own, with nothing of it to repair; a gap before that is a failure.
import { describe, expect, it } from "vitest";
import type { AutomationStudioOfflineStateTrialRan, AutomationStudioOfflineStateTrialStepGap } from "../../../offline-trial/index.ts";
import { automationStudioAnswerFirstOfflineRecordingResult } from "../recording-result.ts";

type Input = Parameters<typeof automationStudioAnswerFirstOfflineRecordingResult>[0];

const gap = (step: number, reason: string): AutomationStudioOfflineStateTrialStepGap => ({ step, reason, cause: "state_rule", actionType: "example.press", fields: [], wentOn: false });

/** A Flow of three steps run on a recording: the first passed, the second failed where the run stopped. */
function answered(stepGaps: readonly AutomationStudioOfflineStateTrialStepGap[]) {
  const keys = ["one", "two", "three"];
  const graph = { nodes: keys.map((key) => ({ id: `node.${key}`, metadata: { bootstrapSymbolicKey: key } })), edges: [] };
  const attempt = (key: string, status: "succeeded" | "failed") => ({ nodeId: `node.${key}`, definitionId: "example.press", status, outputs: { outputId: "example.press" } });
  return automationStudioAnswerFirstOfflineRecordingResult({
    base: { recordingId: "recording.1", place: "kiosk", route: "explore", at: 1, current: true, steps: [] },
    outcome: {
      trial: { record: { execution: "failed", code: "step_failed" } }, stepGaps,
      evidence: { verdict: "inconclusive", reasonCodes: stepGaps.map((each) => each.reason), assertionsChecked: [] }
    } as unknown as AutomationStudioOfflineStateTrialRan,
    seen: { executed: { graph, trace: { attempts: [attempt("one", "succeeded"), attempt("two", "failed")] } }, rowsByNode: new Map() } as unknown as Input["seen"],
    assembly: {
      buildPlan: { plan: { subflows: [{ nodes: keys.map((key) => ({ key })) }] } },
      locator: { nodes: Object.fromEntries(keys.map((_key, index) => [`0.${index}`, { draftStep: index + 1 }])) }
    } as unknown as Input["assembly"],
    steps: keys.map((key, index) => ({ id: key, position: index + 1 })) as unknown as Input["steps"]
  });
}

describe("a recording whose client came back where it holds nothing of what it showed", () => {
  it("is not covered, and neither is the step that met it nor what came after", () => {
    const result = answered([gap(2, "client_view_not_recorded"), gap(2, "after_unrecorded_act")]);
    expect(result).toMatchObject({ status: "not_covered", why: "The client left and came back there, and the recording does not hold what it showed then." });
    expect(result.steps.map((step) => step.status)).toEqual(["passed", "not_covered", "not_covered"]);
    expect(result.steps[1]!.why).toBe(result.why);
  });

  it("is not covered where an act lost its answer in this recording, and neither is what came after", () => {
    const result = answered([gap(2, "act_answer_lost"), gap(2, "after_unrecorded_act")]);
    expect(result).toMatchObject({ status: "not_covered", why: "The client lost its answer to this step when it ran in this recording, so the recording does not hold whether it took effect." });
    expect(result.steps.map((step) => step.status)).toEqual(["passed", "not_covered", "not_covered"]);
    expect(result.steps[1]!.why).toBe(result.why);
  });

  it("is a failure where the run had already left it, on the step that did", () => {
    const result = answered([gap(1, "missing_transition"), gap(2, "client_view_not_recorded")]);
    expect(result).toMatchObject({ status: "failed" });
    expect(result.steps.map((step) => step.status)).toEqual(["failed", "not_covered", "not_covered"]);
  });

  it("is a failure when missing_transition precedes act_answer_lost too", () => {
    const result = answered([gap(1, "missing_transition"), gap(2, "act_answer_lost")]);
    expect(result).toMatchObject({ status: "failed" });
    expect(result.steps.map((step) => step.status)).toEqual(["failed", "not_covered", "not_covered"]);
  });

  it("is a failure for any other gap, as before", () => {
    expect(answered([gap(2, "missing_transition")])).toMatchObject({ status: "failed" });
  });
});
