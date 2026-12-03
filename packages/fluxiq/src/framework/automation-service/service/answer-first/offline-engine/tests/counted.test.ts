// Which recordings the engine runs a Flow on (`../counted.ts`): each recording whole, except the parts of an attempt that
// waited part way, which vouch for no Flow, and the recordings of runs that sent their target nothing, which are not counted.
import { afterEach, describe, expect, it } from "vitest";
import type { AutomationStudioFlowRecording } from "../../../flow-recordings/index.ts";
import { automationStudioAnswerFirstOfflineCountedOf } from "../counted.ts";
import { runAutomationStudioAnswerFirstOfflineEngine } from "../index.ts";
import { engineInputOf, twoRecordings } from "./offline-fixture.ts";

type CountedRun = Parameters<typeof automationStudioAnswerFirstOfflineCountedOf>[0];
type Row = { status: string; label?: string; liveSteps: number };

const ACT: AutomationStudioFlowRecording["operations"][number] = { actionType: "tap", compared: { actionType: "tap", target: null, parameters: {} }, key: "tap" };

function recording(recordingId: string, attemptId: string, operations = [ACT]): AutomationStudioFlowRecording {
  return { recordingId, attemptId, at: 1, route: "explore", place: "list", operations };
}

/** An attempt `attempt.now`, over the rows kept for earlier ones; `prior` where it is one carried on. */
function runOf(rows: Record<string, Row>, prior?: { liveSteps: number; path: string }): CountedRun {
  const get = async (_projectId: string, _flowId: string, attemptId: string) => {
    const row = rows[attemptId];
    return row && { attempt: { status: row.status, liveSteps: row.liveSteps }, result: { label: row.label } };
  };
  return { attemptId: "attempt.now", prior, input: { projectId: "project", flowId: "flow" }, store: { get } } as unknown as CountedRun;
}

const shown = (counted: Awaited<ReturnType<typeof automationStudioAnswerFirstOfflineCountedOf>>) => counted.map((each) => [each.recording.recordingId, each.reference, each.current, each.part === true]);

describe("the recordings the offline engine counts", () => {
  it("takes each whole, worth what the attempt that made it ended as", async () => {
    const run = runOf({ "attempt.yes": { status: "achieved", label: "confirmed", liveSteps: 3 }, "attempt.no": { status: "budget_out", liveSteps: 3 } });
    const counted = await automationStudioAnswerFirstOfflineCountedOf(run, [recording("one", "attempt.yes"), recording("two", "attempt.no"), recording("three", "attempt.unknown")], recording("own", "build.now"), true);
    expect(shown(counted)).toEqual([["one", "judged_yes", false, false], ["two", "unjudged", false, false], ["three", "unjudged", false, false], ["own", "judged_yes", true, false]]);
  });

  it("takes those of an attempt that went on after waiting part way as parts, the attempt's own included", async () => {
    const run = runOf({ "attempt.now": { status: "waiting_for_person", liveSteps: 2 }, "attempt.old": { status: "achieved", label: "confirmed", liveSteps: 4 } }, { liveSteps: 2, path: "explore" });
    const counted = await automationStudioAnswerFirstOfflineCountedOf(run, [recording("old.1", "attempt.old"), recording("old.2", "attempt.old"), recording("now.1", "attempt.now")], recording("now.2", "build.now"), true);
    expect(counted.map((each) => each.part)).toEqual([true, true, true, true]);
  });

  it("takes an attempt's own as a part where what it did before is in no recording, as a saved Flow's run its client left", async () => {
    const run = runOf({}, { liveSteps: 2, path: "run_flow" });
    expect(shown(await automationStudioAnswerFirstOfflineCountedOf(run, [], recording("now.2", "build.now"), true))).toEqual([["now.2", "judged_yes", true, true]]);
  });

  it("leaves out a wait that sent nothing, and takes whole the recording of the run that then began", async () => {
    const waited = recording("now.1", "attempt.now", []);
    const run = runOf({ "attempt.now": { status: "waiting_for_person", liveSteps: 0 }, "attempt.left": { status: "waiting_for_person", liveSteps: 0 } }, { liveSteps: 0, path: "explore" });
    const counted = await automationStudioAnswerFirstOfflineCountedOf(run, [waited, recording("left", "attempt.left", [])], recording("now.2", "build.now"), true);
    expect(shown(counted)).toEqual([["now.2", "judged_yes", true, false]]);
  });

  it("keeps a recording that names no operation where its attempt did something, or is no longer known", async () => {
    const run = runOf({ "attempt.did": { status: "achieved", label: "confirmed", liveSteps: 2 } });
    const counted = await automationStudioAnswerFirstOfflineCountedOf(run, [recording("did", "attempt.did", []), recording("gone", "attempt.gone", [])], undefined, false);
    expect(counted.map((each) => each.recording.recordingId)).toEqual(["did", "gone"]);
  });
});

describe("a recording that holds only part of its run", () => {
  let fixture: Awaited<ReturnType<typeof twoRecordings>> | undefined;
  afterEach(async () => {
    await fixture?.close();
    fixture = undefined;
  });

  it("is not covered, plainly said, with no Flow run on it and nothing to repair", async () => {
    fixture = await twoRecordings();
    const input = engineInputOf(fixture.ready, fixture, 1);
    const report = await runAutomationStudioAnswerFirstOfflineEngine({ ...input, recordings: input.recordings.map((each) => ({ ...each, part: true as const })) });
    expect(report).toMatchObject({ passed: 0, failed: 0, notCovered: 2, notRun: 0, verdict: "inconclusive", flags: 0 });
    expect(report.recordings[0]).toMatchObject({ status: "not_covered", why: expect.stringContaining("holds only part of its run"), steps: [] });
  });
});
