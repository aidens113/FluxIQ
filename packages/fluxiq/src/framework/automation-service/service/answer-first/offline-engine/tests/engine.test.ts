// The offline engine on real recordings: a Flow that fits a list there at once but not one that
// loads late is failed on the late one, repaired by reading again, and then passes both. Nothing
// reaches the recorded clients, no row reaches a store, and no model is called: the engine's own
// purse proves it, and so does the purse around it.
import { afterEach, describe, expect, it } from "vitest";
import type { ClientGatewayActivity } from "@fluxiq/contracts/client-gateway";
import { automationStudioActivityHub, automationStudioActivityStorage } from "../../../../../../runtime/activity/index.ts";
import { AutomationStudioLlmBuildPurse, automationStudioLlmBuildPurseScope, automationStudioLlmCurrentBuildPurse } from "../../../../../../runtime/llm/build-purse/index.ts";
import type { AutomationStudioAnswerFirstOfflineInput } from "../../../flow-recordings/index.ts";
import { AutomationStudioAnswerFirstOfflineModelCall, automationStudioAnswerFirstOfflineAfterDraft, runAutomationStudioAnswerFirstOfflineEngine } from "../index.ts";
import { engineInputOf, twoRecordings } from "./offline-fixture.ts";

let fixture: Awaited<ReturnType<typeof twoRecordings>> | undefined;

afterEach(async () => {
  await fixture?.close();
  fixture = undefined;
});

/** Runs `work` in a build's activity frame, with every row it emitted. */
async function watched<T>(work: () => Promise<T>): Promise<{ value: T; rows: ClientGatewayActivity[] }> {
  const rows: ClientGatewayActivity[] = [];
  const stop = automationStudioActivityHub.subscribe((event) => {
    if (event.subject.id === "build.offline-test") rows.push(event);
  });
  try {
    const value = await automationStudioActivityStorage.run({ scope: { kind: "build", id: "build.offline-test", projectId: "project.offline-trial" }, pending: false }, work);
    return { value, rows };
  } finally {
    stop();
  }
}

const offlineOf = (): AutomationStudioAnswerFirstOfflineInput => ({
  settings: { recordings: { value: true, setBy: "default" }, offlineEngine: { value: true, setBy: "default" } },
  recordings: { list: async () => [], ofAttempt: async () => undefined, save: async () => undefined, mark: async () => undefined, replace: async () => undefined, notes: async () => [] },
  currentRecording: () => undefined,
  traceStateDomain: undefined
});

describe("the offline engine on two recordings", () => {
  it("passes a Flow on the recording it fits and fails it on the one it does not, step by step, touching nothing live", async () => {
    fixture = await twoRecordings();
    const live = fixture.liveCommands();
    const outer = new AutomationStudioLlmBuildPurse({ ceilingUsd: 1 });
    const input = engineInputOf(fixture.ready, fixture, 1);
    const report = await automationStudioLlmBuildPurseScope(outer, () => runAutomationStudioAnswerFirstOfflineEngine(input));
    expect(report.recordings.map((each) => [each.recordingId, each.status])).toEqual([["recording.ready", "passed"], ["recording.late", "failed"]]);
    expect(report.recordings[1]!.why).toMatch(/other rows than the ones the recording's result was read from/u);
    expect(report.recordings[0]!.steps.map((step) => [step.step, step.status])).toEqual([[1, "passed"], [2, "passed"]]);
    expect(report).toMatchObject({ passed: 1, failed: 1, notCovered: 0, notRun: 0, verdict: "failed", providerCalls: 0 });
    expect(report.flags).toBeGreaterThan(0);
    // Measured: no model call inside or around the engine, and no command reached a recorded client.
    expect(outer.spentCalls()).toBe(0);
    expect(outer.refusal).toBeUndefined();
    expect(fixture.liveCommands()).toBe(live);
    expect(fixture.ready.localDispatches).toEqual([]);
  });

  it("repairs a Flow until it passes every recording, with zero model calls inside the engine", async () => {
    fixture = await twoRecordings();
    const live = fixture.liveCommands();
    let reads = 1;
    const notes: unknown[] = [];
    const outer = new AutomationStudioLlmBuildPurse({ ceilingUsd: 1 });
    const providerCalls: number[] = [];
    const { value: staged, rows } = await watched(() => automationStudioLlmBuildPurseScope(outer, () => automationStudioAnswerFirstOfflineAfterDraft({
      offline: offlineOf(), explored: true, ending: "achieved", stopped: () => false, purseOut: () => false,
      check: async (started) => {
        started();
        const report = await runAutomationStudioAnswerFirstOfflineEngine(engineInputOf(fixture!.ready, fixture!, reads));
        providerCalls.push(report.providerCalls);
        return { kind: "ran", report, recordings: [], viewChars: undefined };
      },
      // The model's repair: read the list again before keeping rows.
      repair: async (note) => {
        notes.push(note);
        reads = 2;
      },
      draftKey: () => `reads.${reads}`
    })));
    expect(staged.simulation).toEqual({ verdict: "passed", flags: 0 });
    expect(staged.failure).toBeUndefined();
    expect(staged.report?.recordings.map((each) => each.status)).toEqual(["passed", "passed"]);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ offlineCheck: { result: { engine: "offline", verdict: "failed", failed: 1, recordings: [{ recording: "recording.ready", status: "passed" }, { recording: "recording.late", status: "failed" }] } } });
    // Measured per engine run, and around the whole repair: none.
    expect(providerCalls).toEqual([0, 0]);
    expect(outer.spentCalls()).toBe(0);
    expect(fixture.liveCommands()).toBe(live);
    // The chat says when the engine runs, started and ended, twice; none of the simulated run's own steps show.
    expect(rows.map((row) => row.detail?.kind)).toEqual(["offline", "offline", "offline", "offline"]);
    expect(rows.map((row) => row.detail?.offline?.phase)).toEqual(["started", "ended", "started", "ended"]);
    expect(rows[1]!.detail?.offline).toEqual({ phase: "ended", scope: "after_draft", outcome: { passed: 1, failed: 1, notCovered: 0, verdict: "failed" } });
    expect(rows[3]!.detail?.offline).toEqual({ phase: "ended", scope: "after_draft", outcome: { passed: 2, failed: 0, notCovered: 0, verdict: "passed" } });
  });

  it("fails loudly when anything inside the engine tries to call a model", async () => {
    fixture = await twoRecordings();
    const input = engineInputOf(fixture.ready, fixture, 1);
    const calling: typeof input = {
      ...input,
      world: (source, recording) => {
        const made = input.world(source, recording);
        return {
          ...made,
          ports: (seen) => {
            const ports = made.ports(seen);
            return {
              ...ports,
              execute: async (run) => {
                // A model call's hold, as the harness makes one before it sends: the engine's empty purse refuses it.
                automationStudioLlmCurrentBuildPurse()?.hold({ projectedCostUsd: 0.01, estimatedInputTokens: 100, maxOutputTokens: 10 });
                return await ports.execute!(run);
              }
            };
          }
        };
      }
    };
    await expect(runAutomationStudioAnswerFirstOfflineEngine(calling)).rejects.toBeInstanceOf(AutomationStudioAnswerFirstOfflineModelCall);
  });

  it("says a recording it cannot read is not run, with why", async () => {
    fixture = await twoRecordings();
    const input = engineInputOf(fixture.ready, fixture, 1);
    const report = await runAutomationStudioAnswerFirstOfflineEngine({ ...input, sourceOf: async () => ({ why: "This recording carries no trace the offline engine can read." }) });
    expect(report.recordings.map((each) => [each.status, each.why])).toEqual([["not_run", "This recording carries no trace the offline engine can read."], ["not_run", "This recording carries no trace the offline engine can read."]]);
    expect(report).toMatchObject({ notRun: 2, verdict: "inconclusive" });
  });

  it("hands the project's datasetCaptureReader to the offline graph options so recorded captures verify cleanly", async () => {
    fixture = await twoRecordings();
    const input = engineInputOf(fixture.ready, fixture, 1);
    const source = await input.sourceOf(fixture.recordings.ready);
    if ("why" in source) throw new Error(source.why);
    const world = input.world(source, fixture.recordings.ready);
    try {
      const ports = world.ports({ rowsByNode: new Map() });
      const options = ports.graphOptions({ runId: "offline.capture-reader", signal: new AbortController().signal });
      expect(options.datasetCaptureReader).toBeDefined();
      expect(typeof options.datasetCaptureReader?.getReceipt).toBe("function");
      expect(typeof options.datasetCaptureReader?.chunks).toBe("function");
    } finally {
      await world.close();
    }
  });
});
