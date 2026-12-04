// A do-while loop whose passes make no progress ends as a failure naming them
// (lane 3, `run-mvcvzwk1-c1d869e4`). What a pass's progress is has its own tests
// (`../../progress/tests/`).
import { describe, expect, it } from "vitest";
import type { AutomationStudioFlowNode } from "../../../../flows/executable/graph/index.ts";
import type { AutomationStudioNodeAttemptTrace } from "../../index.ts";
import { AUTOMATION_STUDIO_REPEAT_NO_PROGRESS_LIMIT, automationStudioRepeatNoProgress } from "../index.ts";

const repeat: AutomationStudioFlowNode = { id: "again", definitionId: "builtin.control.repeat" };
const head = (pass: number, fields: Partial<AutomationStudioNodeAttemptTrace> = {}): AutomationStudioNodeAttemptTrace => ({ attemptId: `again.${pass}`, nodeId: "again", definitionId: repeat.definitionId, startedAt: 1, finishedAt: 1, status: "succeeded", route: "body", inputs: {}, outputs: { pass }, effects: [], ...fields });

describe("a do-while loop that makes no progress", () => {
  it("fails the head of the next pass once three passes in a row made none, saying which passes and where it stopped", () => {
    const stalled = automationStudioRepeatNoProgress({ node: repeat, attempt: head(5), progress: { stillPasses: 3 } });
    expect(AUTOMATION_STUDIO_REPEAT_NO_PROGRESS_LIMIT).toBe(3);
    expect(stalled).toMatchObject({ nodeId: "again", status: "failed", route: "failed", outputs: { pass: 4 }, failure: { category: "unexpected_state", code: "repeat.no_progress", retryable: false } });
    expect(stalled!.failure!.actual).toBe("Passes 2 to 4 of this repeat stored no new rows and showed nothing this repeat had not already seen, so the loop stopped before pass 5 instead of doing the same again.");
    expect(stalled!.message).toContain("The loop made no progress");
  });

  it("says how many passes they were when the loop was left and entered again between them", () => {
    const stalled = automationStudioRepeatNoProgress({ node: repeat, attempt: head(1), progress: { stillPasses: 3 } });
    expect(stalled!.failure!.actual).toBe("The last 3 passes of this repeat stored no new rows and showed nothing this repeat had not already seen, so the loop stopped before pass 1 instead of doing the same again.");
  });

  it("lets the loop go on while fewer than three passes in a row got nowhere", () => {
    expect(automationStudioRepeatNoProgress({ node: repeat, attempt: head(4), progress: { stillPasses: 2 } })).toBeUndefined();
  });

  it("answers nothing for any attempt but a Repeat beginning a pass", () => {
    const progress = { stillPasses: 5 };
    expect(automationStudioRepeatNoProgress({ node: repeat, attempt: head(4, { route: "done" }), progress })).toBeUndefined();
    expect(automationStudioRepeatNoProgress({ node: repeat, attempt: head(4, { status: "failed", route: "failed" }), progress })).toBeUndefined();
    expect(automationStudioRepeatNoProgress({ node: { id: "read", definitionId: "builtin.policy.action" }, attempt: head(4), progress })).toBeUndefined();
  });
});
