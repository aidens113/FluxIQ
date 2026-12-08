// When the offline engine runs after the draft, and what the attempt is told when it does not: a
// replay with nothing to repair skips it; no input, the engine off, nothing to run on or a Stop is a
// plain note; recordings it cannot run on fail the attempt with the cause; a failure is repaired
// until it passes, unless the result was never reached, the money is spent, or the same failure
// keeps coming back after a different way was asked for.
import { describe, expect, it } from "vitest";
import type { ClientGatewayActivity } from "@fluxiq/contracts/client-gateway";
import type { JsonObject } from "../../../../../../core/index.ts";
import { automationStudioActivityHub, automationStudioActivityStorage } from "../../../../../../runtime/activity/index.ts";
import type { AutomationStudioAnswerFirstOfflineInput } from "../../../flow-recordings/index.ts";
import { automationStudioAnswerFirstOfflineAfterDraft, automationStudioAnswerFirstOfflineReportOf, type AutomationStudioAnswerFirstOfflineChecked, type AutomationStudioAnswerFirstOfflineRecordingResult, type AutomationStudioAnswerFirstOfflineStageInput } from "../index.ts";

const settings = (offlineEngine = true): AutomationStudioAnswerFirstOfflineInput["settings"] => ({ recordings: { value: true, setBy: "default" }, offlineEngine: { value: offlineEngine, setBy: offlineEngine ? "default" : "project" } });
const offlineOf = (offlineEngine = true): AutomationStudioAnswerFirstOfflineInput => ({
  settings: settings(offlineEngine),
  recordings: { list: async () => [], ofAttempt: async () => undefined, save: async () => undefined, mark: async () => undefined, replace: async () => undefined, notes: async () => [] },
  currentRecording: () => undefined,
  traceStateDomain: undefined
});

const recording = (recordingId: string, status: AutomationStudioAnswerFirstOfflineRecordingResult["status"], failedStep?: number): AutomationStudioAnswerFirstOfflineRecordingResult => ({
  recordingId, place: "list", route: "explore", at: 1, current: false, status,
  ...(status === "not_run" ? { why: "The engine refused its recording." } : {}),
  steps: failedStep === undefined ? [{ step: 1, status: "passed" }] : [{ step: failedStep, status: "failed", why: "The recording holds no answer for what it sent." }]
});
const ran = (...recordings: AutomationStudioAnswerFirstOfflineRecordingResult[]): AutomationStudioAnswerFirstOfflineChecked => ({ kind: "ran", report: automationStudioAnswerFirstOfflineReportOf(recordings, 0), recordings: [], viewChars: undefined });

async function staged(over: Partial<AutomationStudioAnswerFirstOfflineStageInput>) {
  const rows: ClientGatewayActivity[] = [];
  const checks: number[] = [];
  const repairs: JsonObject[] = [];
  const stop = automationStudioActivityHub.subscribe((event) => {
    if (event.subject.id === "build.after-draft") rows.push(event);
  });
  try {
    const result = await automationStudioActivityStorage.run({ scope: { kind: "build", id: "build.after-draft", projectId: "project.after-draft" }, pending: false }, () => automationStudioAnswerFirstOfflineAfterDraft({
      offline: offlineOf(), explored: true, ending: "achieved", stopped: () => false, purseOut: () => false,
      check: async () => {
        checks.push(checks.length + 1);
        return ran(recording("recording.one", "passed"));
      },
      repair: async (note) => {
        repairs.push(note);
      },
      draftKey: () => "draft",
      ...over
    }));
    return { result, rows, checks, repairs, notes: rows.map((row) => row.detail?.offline?.note).filter((note) => note !== undefined) };
  } finally {
    stop();
  }
}

describe("the offline engine after the draft", () => {
  it("t1144 WF-9: a stop that follows a person's refusal says the person did not allow it, not only that the task was stopped", async () => {
    const { result, notes, checks } = await staged({ stopped: () => true, ending: "stopped_by_person", declined: () => "You did not allow FluxIQ to delete or remove something, so it did not do that." });
    expect(result.simulation).toEqual({ verdict: "not_run", flags: 0 });
    expect(checks).toEqual([]);
    expect(notes).toEqual(["You did not allow FluxIQ to delete or remove something, so it did not do that. The task stopped there, so the Flow was not checked against its recordings."]);
  });

  it("t1144 WF-9: a stop with no refusal before it says what it always said", async () => {
    const { notes } = await staged({ stopped: () => true, ending: "stopped_by_person", declined: () => undefined });
    expect(notes).toEqual(["You stopped the task, so the Flow was not checked against its recordings."]);
  });

  it("skips a saved Flow that ran to its end with nothing to repair, and says nothing", async () => {
    const { result, rows, checks } = await staged({ explored: false });
    expect(result).toEqual({});
    expect(rows).toEqual([]);
    expect(checks).toEqual([]);
  });

  it("leaves a Flow whose attempt waits for a client to connect for when it is carried on, and says so", async () => {
    const { result, notes, checks, repairs } = await staged({ ending: "waiting_for_client" });
    expect(result).toEqual({ simulation: { verdict: "not_run", flags: 0 } });
    expect(notes).toEqual(["The task is waiting for a client to connect, so the Flow was not checked against its recordings yet. It is checked once the task is carried on."]);
    expect(checks).toEqual([]);
    expect(repairs).toEqual([]);
  });

  it("carries on with a plain note when there is no offline input, and leaves the slot empty", async () => {
    const { result, notes, checks } = await staged({ offline: undefined });
    expect(result).toEqual({});
    expect(notes).toEqual(["The offline engine was not run: this attempt was given no offline input."]);
    expect(checks).toEqual([]);
  });

  it("carries on with a plain note naming the setting and who set it when the engine is off", async () => {
    const { result, notes, checks } = await staged({ offline: offlineOf(false) });
    expect(result).toEqual({ simulation: { verdict: "not_run", flags: 0 } });
    expect(notes).toEqual(["The offline engine is turned off (set by project), so the Flow was not checked against its recordings."]);
    expect(checks).toEqual([]);
  });

  it("carries on with a plain note when there is nothing to run on", async () => {
    const { result, notes } = await staged({ check: async () => ({ kind: "nothing", note: "This Flow has no recordings yet, so the offline engine had nothing to run it on." }) });
    expect(result).toEqual({ simulation: { verdict: "not_run", flags: 0 } });
    expect(notes).toEqual(["This Flow has no recordings yet, so the offline engine had nothing to run it on."]);
  });

  it("fails the attempt with the cause when recordings exist and the engine cannot run the Flow on them", async () => {
    const cannot = await staged({ check: async () => ({ kind: "failed", cause: "The Flow's recordings could not be read." }) });
    expect(cannot.result).toEqual({ simulation: { verdict: "not_run", flags: 0 }, failure: "The Flow's recordings could not be read." });
    expect(cannot.rows.at(-1)?.detail).toMatchObject({ kind: "offline", status: "failed", offline: { phase: "ended", scope: "after_draft", note: "The Flow's recordings could not be read." } });
    const refused = await staged({ check: async () => ran(recording("recording.one", "passed"), recording("recording.two", "not_run")) });
    expect(refused.result.failure).toBe("The offline engine could not run the Flow on 1 of its recordings: recording.two: The engine refused its recording.");
    expect(refused.result.refusedRecording).toBe(true);
    expect(cannot.result.refusedRecording).toBeUndefined();

    const unpunctuated = await staged({
      check: async () => ran({
        ...recording("recording.two", "not_run"),
        why: "the engine refused its recording (missing_artifact): event trace#7 references sha256 abc, which this trace never captured"
      })
    });
    expect(unpunctuated.result.failure).toMatch(/which this trace never captured\.$/u);
    expect(unpunctuated.result.refusedRecording).toBe(true);
  });

  it("repairs a failure, told the gaps, until every recording passes", async () => {
    const answers = [ran(recording("recording.one", "passed"), recording("recording.two", "failed", 2)), ran(recording("recording.one", "passed"), recording("recording.two", "failed", 3)), ran(recording("recording.one", "passed"), recording("recording.two", "passed"))];
    let key = 0;
    const repairs: JsonObject[] = [];
    const repair = async (note: JsonObject): Promise<void> => {
      repairs.push(note);
      key += 1;
    };
    const { result } = await staged({ check: async () => answers.shift()!, draftKey: () => `draft.${key}`, repair });
    expect(result.simulation).toEqual({ verdict: "passed", flags: 0 });
    expect(repairs).toHaveLength(2);
    expect(repairs[0]).toMatchObject({ offlineCheck: { result: { verdict: "failed", recordings: [{ status: "passed" }, { status: "failed", steps: [{ step: 2, status: "failed" }] }] } } });
    expect(repairs[0]).not.toHaveProperty("offlineCheck.repeated");
  });

  it("steers a repeat onto another way once, then ends the repair as loop detection; the result stands", async () => {
    const failing = () => ran(recording("recording.two", "failed", 2));
    const { result, repairs, notes } = await staged({ check: async () => failing(), draftKey: () => "the same draft" });
    expect(repairs).toHaveLength(2);
    expect(repairs[1]).toHaveProperty("offlineCheck.repeated");
    expect(result.simulation).toEqual({ verdict: "failed", flags: 1 });
    expect(result.failure).toBeUndefined();
    expect(notes.at(-1)).toMatch(/kept failing the same way/u);
  });

  it("stops immediately without re-running offline check when repair returns unchangedStop after no draft edit", async () => {
    let checks = 0;
    const seenRepairs: JsonObject[] = [];
    const { result, notes } = await staged({
      check: async () => {
        checks += 1;
        return ran(recording("recording.two", "failed", 2));
      },
      repair: async (note) => {
        seenRepairs.push(note);
        return { unchangedStop: true };
      },
      draftKey: () => "the same draft"
    });
    expect(checks).toBe(1);
    expect(seenRepairs).toHaveLength(1);
    expect(result.simulation).toEqual({ verdict: "failed", flags: 1 });
    expect(notes.at(-1)).toMatch(/no draft change/u);
  });

  it("checks but never repairs a budget-out or a spent purse, and neither checks nor repairs again after a Stop during the repair", async () => {
    let checked = 0;
    const failing = async () => {
      checked += 1;
      return ran(recording("recording.two", "failed", 2));
    };
    for (const over of [{ ending: "budget_out" as const }, { purseOut: () => true }]) {
      checked = 0;
      const { result, repairs } = await staged({ check: failing, ...over });
      expect(checked).toBe(1);
      expect(repairs).toEqual([]);
      expect(result.simulation).toEqual({ verdict: "failed", flags: 1 });
    }
    // A Stop pressed during the first repair, whether the repair returns or throws for it: what was found stands.
    for (const threw of [false, true]) {
      let stopped = false;
      let repaired = 0;
      checked = 0;
      const stopping = async (): Promise<void> => {
        repaired += 1;
        stopped = true;
        if (threw) throw new DOMException("Build stopped.", "AbortError");
      };
      const { result, notes } = await staged({ check: failing, stopped: () => stopped, repair: stopping, draftKey: () => `draft.${String(stopped)}` });
      expect([checked, repaired]).toEqual([1, 1]);
      expect(result).toMatchObject({ simulation: { verdict: "failed", flags: 1 }, report: { failed: 1 } });
      expect(notes).toEqual(["You stopped the task, so what the offline check found was not repaired."]);
    }
  });

  it("says a check the Stop cut short did not finish, whatever it threw or answered, and fails nothing for it", async () => {
    const aborted = () => { throw new DOMException("Build stopped.", "AbortError"); };
    const cutShort = [aborted, () => ran(recording("recording.one", "not_run")), () => ran(recording("recording.one", "failed", 2)), (): AutomationStudioAnswerFirstOfflineChecked => ({ kind: "failed", cause: "The Flow's recordings could not be read." })];
    for (const answered of cutShort) {
      let stopped = false;
      const { result, rows, repairs, notes } = await staged({
        stopped: () => stopped,
        check: async (started) => {
          started();
          stopped = true;
          return answered();
        }
      });
      expect(result).toEqual({ simulation: { verdict: "not_run", flags: 0 } });
      expect(repairs).toEqual([]);
      expect(notes).toEqual(["You stopped the task while the Flow was being checked against its recordings, so that check did not finish."]);
      // The row that said it started says it ended.
      expect(rows.at(-1)?.detail).toMatchObject({ kind: "offline", offline: { phase: "ended", scope: "after_draft" } });
      expect(rows.at(-1)?.detail).not.toMatchObject({ status: "failed" });
    }
  });

  it("hands on a throw that is no Stop's: a service that closes stops its attempt where it stands", async () => {
    await expect(staged({ check: async () => { throw new DOMException("Closing.", "AbortError"); } })).rejects.toThrow("Closing.");
    await expect(staged({ check: async () => ran(recording("recording.two", "failed", 2)), repair: async () => { throw new Error("The repair broke."); } })).rejects.toThrow("The repair broke.");
  });

  it("carries failing step number, action, target, error code, and completion_check warning into offlineCheck repair notes", async () => {
    const repairNotes: JsonObject[] = [];
    const { result } = await staged({
      check: async () => ran(
        {
          recordingId: "recording.two",
          place: "search",
          route: "explore",
          at: 1,
          current: true,
          status: "failed",
          why: "The step stopped.",
          steps: [{
            step: 17,
            label: "example.move (target://search)",
            actionId: "example.move",
            target: "target://search",
            status: "failed",
            code: "environment.view_not_settled",
            why: "The step ended somewhere other than expected."
          }]
        }
      ),
      repair: async (note) => {
        repairNotes.push(note);
        return { unchangedStop: true };
      }
    });
    expect(result.simulation).toEqual({ verdict: "failed", flags: 1 });
    expect(repairNotes[0]).toMatchObject({
      offlineCheck: {
        said: expect.stringMatching(/step 17.*example\.move.*environment\.view_not_settled.*answer_first\.offline_failed_unchanged/u),
        failingSteps: [{
          recording: "recording.two",
          step: 17,
          actionId: "example.move",
          target: "target://search",
          code: "environment.view_not_settled"
        }],
        result: {
          recordings: [{
            steps: [{
              step: 17,
              actionId: "example.move",
              target: "target://search",
              status: "failed",
              code: "environment.view_not_settled"
            }]
          }]
        }
      }
    });
  });

  it("does not run at all after a person's Stop, and says so", async () => {
    const { result, notes, checks } = await staged({ ending: "stopped_by_person" });
    expect(checks).toEqual([]);
    expect(result).toEqual({ simulation: { verdict: "not_run", flags: 0 } });
    expect(notes).toEqual(["You stopped the task, so the Flow was not checked against its recordings."]);
  });
});
