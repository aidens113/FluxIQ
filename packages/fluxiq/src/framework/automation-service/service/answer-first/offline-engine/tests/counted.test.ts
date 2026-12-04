// Which recordings the engine runs a Flow on (`../counted.ts`): the attempt's own as it stands and every saved one that holds
// its run's whole way. One that holds only part of it vouches for no Flow, so it is not covered, plainly said.
import { afterEach, describe, expect, it } from "vitest";
import type { AutomationStudioFlowRecording } from "../../../flow-recordings/index.ts";
import { automationStudioAnswerFirstOfflineCountedOf } from "../counted.ts";
import { runAutomationStudioAnswerFirstOfflineEngine } from "../index.ts";
import { engineInputOf, twoRecordings } from "./offline-fixture.ts";

type CountedRun = Parameters<typeof automationStudioAnswerFirstOfflineCountedOf>[0];
type Row = { status: string; label?: string };

const ACT: AutomationStudioFlowRecording["operations"][number] = { actionType: "tap", compared: { actionType: "tap", target: null, parameters: {} }, key: "tap" };

function recording(recordingId: string, attemptId: string, way: AutomationStudioFlowRecording["way"]): AutomationStudioFlowRecording {
  return { recordingId, attemptId, at: 1, route: "explore", place: "list", way, operations: [ACT] };
}

/** An attempt over the rows kept for earlier ones. */
function runOf(rows: Record<string, Row>): CountedRun {
  const get = async (_projectId: string, _flowId: string, attemptId: string) => {
    const row = rows[attemptId];
    return row && { attempt: { status: row.status }, result: { label: row.label } };
  };
  return { input: { projectId: "project", flowId: "flow" }, store: { get } } as unknown as CountedRun;
}

const shown = (counted: Awaited<ReturnType<typeof automationStudioAnswerFirstOfflineCountedOf>>) => counted.map((each) => [each.recording.recordingId, each.reference, each.current, each.part]);

describe("the recordings the offline engine counts", () => {
  it("takes each whole one, worth what the attempt that made it ended as, and the attempt's own as it stands", async () => {
    const run = runOf({ "attempt.yes": { status: "achieved", label: "confirmed" }, "attempt.unsure": { status: "achieved", label: "unverified" } });
    const counted = await automationStudioAnswerFirstOfflineCountedOf(run, [recording("one", "attempt.yes", "whole"), recording("two", "attempt.unsure", "whole"), recording("three", "attempt.unknown", "whole")], recording("own", "build.now", "part"), true);
    expect(shown(counted)).toEqual([["one", "judged_yes", false, undefined], ["two", "unjudged", false, undefined], ["three", "unjudged", false, undefined], ["own", "judged_yes", true, undefined]]);
  });

  it("takes the attempt's own in place of what is kept of it so far", async () => {
    const counted = await automationStudioAnswerFirstOfflineCountedOf(runOf({}), [recording("own", "attempt.now", "cut"), recording("one", "attempt.other", "whole")], recording("own", "build.now", "part"), true);
    expect(shown(counted)).toEqual([["one", "unjudged", false, undefined], ["own", "judged_yes", true, undefined]]);
  });

  it("takes one whose run never reached its result, and any that lacks something its run did, as the part it is", async () => {
    const run = runOf({ "attempt.cut": { status: "achieved", label: "confirmed" } });
    const counted = await automationStudioAnswerFirstOfflineCountedOf(run, [recording("left", "attempt.left", "part"), recording("cut", "attempt.cut", "cut")], recording("own", "build.now", "cut"), true);
    expect(counted.map((each) => each.part)).toEqual(["unfinished", "cut", "cut"]);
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
    const [ready, late] = input.recordings;
    const report = await runAutomationStudioAnswerFirstOfflineEngine({ ...input, recordings: [{ ...ready!, part: "unfinished" }, { ...late!, part: "cut" }] });
    expect(report).toMatchObject({ passed: 0, failed: 0, notCovered: 2, notRun: 0, verdict: "inconclusive", flags: 0 });
    expect(report.recordings.map((each) => [each.status, each.part, each.steps.length])).toEqual([["not_covered", true, 0], ["not_covered", true, 0]]);
    expect(report.recordings[0]!.why).toContain("was not carried on");
    expect(report.recordings[1]!.why).toContain("was not recorded");
  });

  it("neither makes the verdict nor spoils it", async () => {
    fixture = await twoRecordings();
    const input = engineInputOf(fixture.ready, fixture, 1);
    const [ready, late] = input.recordings;
    const report = await runAutomationStudioAnswerFirstOfflineEngine({ ...input, recordings: [ready!, { ...late!, part: "unfinished" }] });
    expect(report).toMatchObject({ passed: 1, failed: 0, notCovered: 1, verdict: "passed" });
  });
});
