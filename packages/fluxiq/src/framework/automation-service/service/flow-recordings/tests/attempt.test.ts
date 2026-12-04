// @fluxiq-test-group real-sql
// A Flow's recordings (t1114 B10a) in a real project database: an attempt that explored has its
// recording saved with its Flow and read back whole; one whose saved Flow held saves none; the
// settings off record and save nothing; saving twice keeps one; page states recordings share are
// stored once; replacing deletes the old recording and its trace and notes why. An attempt that waited and
// was carried on has one recording, its segments joined, whole once it reached its result (t1138).
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { AutomationStudioTaskAttempt, AutomationStudioTaskAttemptPath } from "@fluxiq/contracts/automation";
import { admitClientGatewayTraceForMatching, CLIENT_GATEWAY_PROTOCOL_VERSION, CLIENT_GATEWAY_TRACE_CAPTURE_BOUNDARY_VERSION, CLIENT_GATEWAY_TRACE_SCHEMA_VERSION } from "../../../../../client-gateway/index.ts";
import { AutomationStudioProjectDatabasePool, AutomationStudioProjectGatewayTraceStore } from "../../../../persistence/automation/index.ts";
import { AutomationStudioGatewayTraceAttemptRecordings } from "../../../../../runtime/recording/gateway-trace/attempt-recording/index.ts";
import { SCRIPTED_ACTION, scriptedGatewayRun } from "../../../../../runtime/recording/gateway-trace/attempt-recording/tests/scripted-gateway.ts";
import { AutomationStudioGatewayTraceServicePools } from "../../../../../runtime/recording/gateway-trace/wiring/index.ts";
import { AutomationStudioOfflineSettingsBinding } from "../../offline-settings/index.ts";
import { automationStudioFlowRecordingAttempt, automationStudioFlowRecordingsOf, AutomationStudioFlowRecordingTraces, type AutomationStudioAnswerFirstOfflineInput, type AutomationStudioFlowRecording } from "../index.ts";
import type { AutomationStudioFlowRecordingCarriedOn } from "../carried-on.ts";

const PROJECT = "project.flow-recordings";
const FLOW = "flow.recorded";
const CONTRACTS = {
  "client-gateway.protocol": CLIENT_GATEWAY_PROTOCOL_VERSION,
  "client-gateway.trace-schema": String(CLIENT_GATEWAY_TRACE_SCHEMA_VERSION),
  "client-gateway.trace-capture-boundary": String(CLIENT_GATEWAY_TRACE_CAPTURE_BOUNDARY_VERSION)
};

const cleanups: (() => Promise<void>)[] = [];
/** Each attempt starts a millisecond after the last, so a Flow's recordings list in the order they were made. */
let clock = 1_800_000_000_000;
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** A service stand-in that owns a real per-project pool, as the service adopts its own. */
async function service() {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), "automation-studio-flow-recordings-"));
  const pool = new AutomationStudioProjectDatabasePool({ rootDir });
  cleanups.push(async () => {
    await pool.closeAll();
    await rm(rootDir, { recursive: true, force: true });
  });
  const owner = {};
  AutomationStudioGatewayTraceServicePools.adopt(owner, pool, () => undefined);
  return { owner, pool };
}

/** One attempt run through the recorded path, sending `steps` commands, ending on `path`. */
async function attemptOn(owner: object, input: { steps: number; path: AutomationStudioTaskAttemptPath; attemptId: string; status?: AutomationStudioTaskAttempt["status"]; carriedOn?: AutomationStudioFlowRecordingCarriedOn; throws?: boolean; extra?: (index: number) => Record<string, string> }) {
  const recordings = new AutomationStudioGatewayTraceAttemptRecordings();
  let seen: { offline: AutomationStudioAnswerFirstOfflineInput; midway: AutomationStudioFlowRecording | undefined; admitted: number } | undefined;
  const answer = await automationStudioFlowRecordingAttempt({ owner, projectId: PROJECT, flowId: FLOW, buildId: `build.${input.attemptId}`, place: "https://shop.example/start", traceStateDomain: undefined, recordings, carriedOn: input.carriedOn, now: () => ++clock }, async (offline, identify) => {
    const attempt = { attemptId: input.attemptId, path: input.path, status: input.status ?? "achieved" as const };
    identify(() => attempt);
    if (input.steps > 0) await scriptedGatewayRun({ steps: input.steps, trace: recordings.gatewaySource(undefined), ...(input.extra ? { extra: input.extra } : {}) });
    const midway = offline.currentRecording();
    // Read while the attempt runs, as its own engine reads it.
    seen = { offline, midway, admitted: midway === undefined ? 0 : (await admittedOperations(midway)).length };
    if (input.throws) throw new Error("the attempt threw");
    return { attempt };
  });
  return { answer, ...seen! };
}

async function admittedOperations(recording: AutomationStudioFlowRecording) {
  const source = await AutomationStudioFlowRecordingTraces.traceOf(recording);
  if (source === undefined) throw new Error("no trace");
  const admission = await admitClientGatewayTraceForMatching({ store: source.store, traceId: source.traceId, contractVersions: CONTRACTS });
  expect(admission.refusal).toBeNull();
  return admission.operations;
}

describe("an attempt that explored", () => {
  it("is handed its offline input, then saves its recording with the Flow, read back whole from the project database", async () => {
    const { owner } = await service();
    const { offline, midway, admitted } = await attemptOn(owner, { steps: 3, path: "explore", attemptId: "attempt.1" });
    expect(offline.settings).toEqual({ recordings: { value: true, setBy: "default" }, offlineEngine: { value: true, setBy: "default" } });
    expect(offline.traceStateDomain).toBeUndefined();
    // While the attempt ran, its recording so far: named by its build until the attempt ends.
    expect(midway).toMatchObject({ attemptId: "build.attempt.1", route: "explore", way: "part", place: "https://shop.example/start" });
    expect(midway?.operations).toHaveLength(3);
    expect(admitted).toBe(3);

    const kept = await automationStudioFlowRecordingsOf(owner).list(PROJECT, FLOW);
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ recordingId: midway!.recordingId, attemptId: "attempt.1", route: "explore", way: "whole", place: "https://shop.example/start" });
    expect(kept[0]!.operations.map((operation) => operation.actionType)).toEqual([SCRIPTED_ACTION, SCRIPTED_ACTION, SCRIPTED_ACTION]);
    expect(await admittedOperations(kept[0]!)).toHaveLength(3);
    // The same store is what the next attempt is handed.
    expect(offline.recordings).toBe(automationStudioFlowRecordingsOf(owner));
  });

  it("saves a repair as a repair, and nothing for an attempt whose saved Flow held", async () => {
    const { owner } = await service();
    await attemptOn(owner, { steps: 1, path: "run_flow", attemptId: "attempt.held" });
    expect(await automationStudioFlowRecordingsOf(owner).list(PROJECT, FLOW)).toEqual([]);
    await attemptOn(owner, { steps: 2, path: "run_flow_then_repair", attemptId: "attempt.repaired" });
    await attemptOn(owner, { steps: 1, path: "run_flow_then_explore", attemptId: "attempt.explored-on" });
    const kept = await automationStudioFlowRecordingsOf(owner).list(PROJECT, FLOW);
    expect(kept.map((recording) => [recording.attemptId, recording.route])).toEqual([["attempt.repaired", "repair"], ["attempt.explored-on", "explore"]]);
  });
});

/** The press that carried `attemptId` on: what it had done by then. */
function press(attemptId: string, before: { liveSteps: number; path: string; steps?: number; acts?: number }): AutomationStudioFlowRecordingCarriedOn {
  const many = (count: number | undefined) => Array.from({ length: count ?? 0 }, () => ({}));
  return { projectId: PROJECT, flowId: FLOW, attemptId, opened: false, before: { attempt: { liveSteps: before.liveSteps, path: before.path }, steps: many(before.steps) }, acts: { acts: many(before.acts) } };
}

const waits = { status: "waiting_for_person", path: "explore" } as const;
const shape = (recordings: readonly AutomationStudioFlowRecording[]) => recordings.map((each) => [each.attemptId, each.way, each.route, each.operations.length]);

describe("an attempt that waited and was carried on", () => {
  it("has one recording, its segments joined in order, a part until it reached its result and whole after", async () => {
    const { owner, pool } = await service();
    const store = automationStudioFlowRecordingsOf(owner);
    await attemptOn(owner, { steps: 2, attemptId: "attempt.1", ...waits, extra: () => ({ part: "first" }) });
    const [began] = await store.list(PROJECT, FLOW);
    expect(shape([began!])).toEqual([["attempt.1", "part", "explore", 2]]);

    const again = await attemptOn(owner, { steps: 1, attemptId: "attempt.1", ...waits, extra: () => ({ part: "second" }), carriedOn: press("attempt.1", { liveSteps: 2, path: "explore", steps: 2 }) });
    // While it runs: the recording it began, with what it has sent since.
    expect(again.midway).toMatchObject({ recordingId: began!.recordingId, at: began!.at, way: "part" });
    expect(again.midway?.operations).toHaveLength(3);
    expect(again.admitted).toBe(3);
    expect(shape(await store.list(PROJECT, FLOW))).toEqual([["attempt.1", "part", "explore", 3]]);

    await attemptOn(owner, { steps: 1, attemptId: "attempt.1", path: "run_flow_then_repair", extra: () => ({ part: "third" }), carriedOn: press("attempt.1", { liveSteps: 3, path: "explore", steps: 3 }) });
    const kept = await store.list(PROJECT, FLOW);
    expect(shape(kept)).toEqual([["attempt.1", "whole", "repair", 4]]);
    expect(kept[0]!.recordingId).toBe(began!.recordingId);
    const operations = await admittedOperations(kept[0]!);
    expect(operations.map((operation) => (operation.compared.parameters as { part: string }).part)).toEqual(["first", "first", "second", "third"]);

    // Only the trace it is kept in is left, and replacing it removes that one.
    const traces = await AutomationStudioProjectGatewayTraceStore.open({ pool, projectId: PROJECT });
    const { recordingId } = kept[0]!;
    try {
      const held = async () => (await Promise.all([recordingId, `${recordingId}:v2`, `${recordingId}:v3`].map(async (each) => ((await traces.readManifest(each)) ? each.slice(recordingId.length) : undefined)))).filter((each) => each !== undefined);
      expect(await held()).toEqual([":v3"]);
      await attemptOn(owner, { steps: 1, path: "explore", attemptId: "attempt.new" });
      await store.replace(PROJECT, FLOW, recordingId, (await store.list(PROJECT, FLOW))[1]!.recordingId, "the checkout changed");
      expect(await held()).toEqual([]);
    } finally {
      await traces.close();
    }
  });

  it("keeps nothing for a segment that sent nothing, and the recording it began is what it was", async () => {
    const { owner } = await service();
    const store = automationStudioFlowRecordingsOf(owner);
    await attemptOn(owner, { steps: 0, attemptId: "attempt.1", ...waits });
    expect(await store.list(PROJECT, FLOW)).toEqual([]);
    await attemptOn(owner, { steps: 2, attemptId: "attempt.1", ...waits, carriedOn: press("attempt.1", { liveSteps: 0, path: "explore" }) });
    await attemptOn(owner, { steps: 0, attemptId: "attempt.1", ...waits, carriedOn: press("attempt.1", { liveSteps: 2, path: "explore", steps: 2 }) });
    expect(shape(await store.list(PROJECT, FLOW))).toEqual([["attempt.1", "part", "explore", 2]]);
    // There was nothing left to do: what it began is its whole way.
    await attemptOn(owner, { steps: 0, attemptId: "attempt.1", path: "explore", carriedOn: press("attempt.1", { liveSteps: 2, path: "explore", steps: 2 }) });
    expect(shape(await store.list(PROJECT, FLOW))).toEqual([["attempt.1", "whole", "explore", 2]]);
  });

  it("keeps a saved Flow's run that was cut off, and one that went on to its result is whole with it", async () => {
    const { owner } = await service();
    const store = automationStudioFlowRecordingsOf(owner);
    await attemptOn(owner, { steps: 2, attemptId: "attempt.1", status: "waiting_for_person", path: "run_flow" });
    expect(shape(await store.list(PROJECT, FLOW))).toEqual([["attempt.1", "part", "explore", 2]]);
    await attemptOn(owner, { steps: 1, attemptId: "attempt.1", path: "run_flow_then_explore", carriedOn: press("attempt.1", { liveSteps: 2, path: "run_flow", steps: 3 }) });
    expect(shape(await store.list(PROJECT, FLOW))).toEqual([["attempt.1", "whole", "explore", 3]]);
  });

  it("is cut where it went on past what its recording holds: Core died in a segment, or recordings were off", async () => {
    const { owner } = await service();
    const store = automationStudioFlowRecordingsOf(owner);
    const carriedOn = press("attempt.1", { liveSteps: 2, path: "explore", steps: 2 });
    await attemptOn(owner, { steps: 2, attemptId: "attempt.1", ...waits });
    // As a Core that dies in the segment leaves it: marked as the segment began, and never kept again.
    let during: readonly AutomationStudioFlowRecording[] = [];
    const recordings = new AutomationStudioGatewayTraceAttemptRecordings();
    void automationStudioFlowRecordingAttempt({ owner, projectId: PROJECT, flowId: FLOW, buildId: "build.dies", place: "", traceStateDomain: undefined, recordings, carriedOn }, async () => {
      during = await store.list(PROJECT, FLOW);
      return await new Promise<never>(() => undefined);
    });
    await expect.poll(() => shape(during)).toEqual([["attempt.1", "cut", "explore", 2]]);
    await attemptOn(owner, { steps: 1, attemptId: "attempt.1", path: "explore", carriedOn });
    expect(shape(await store.list(PROJECT, FLOW))).toEqual([["attempt.1", "cut", "explore", 3]]);

    await attemptOn(owner, { steps: 2, attemptId: "attempt.2", ...waits });
    await AutomationStudioOfflineSettingsBinding.of(owner).panel.setProject(PROJECT, { recordings: false });
    await attemptOn(owner, { steps: 1, attemptId: "attempt.2", path: "explore", carriedOn: press("attempt.2", { liveSteps: 2, path: "explore", steps: 2 }) });
    expect(shape(await store.list(PROJECT, FLOW))).toEqual([["attempt.1", "cut", "explore", 3], ["attempt.2", "cut", "explore", 2]]);
  });

  it("is cut where what it did before was never recorded, and whole where a call that reached nobody was all it did", async () => {
    const { owner } = await service();
    const store = automationStudioFlowRecordingsOf(owner);
    await attemptOn(owner, { steps: 1, attemptId: "attempt.1", path: "explore", carriedOn: press("attempt.1", { liveSteps: 2, path: "explore", acts: 1 }) });
    await attemptOn(owner, { steps: 1, attemptId: "attempt.2", path: "explore", carriedOn: press("attempt.2", { liveSteps: 1, path: "explore" }) });
    expect(shape(await store.list(PROJECT, FLOW))).toEqual([["attempt.1", "cut", "explore", 1], ["attempt.2", "whole", "explore", 1]]);
  });

  it("keeps what it explored as the part it is when it throws, and as whole when it threw after its result", async () => {
    const { owner } = await service();
    const store = automationStudioFlowRecordingsOf(owner);
    await expect(attemptOn(owner, { steps: 2, attemptId: "attempt.1", status: "working", path: "explore", throws: true })).rejects.toThrow("the attempt threw");
    await expect(attemptOn(owner, { steps: 1, attemptId: "attempt.1", path: "explore", throws: true, carriedOn: press("attempt.1", { liveSteps: 2, path: "explore", steps: 2 }) })).rejects.toThrow("the attempt threw");
    expect(shape(await store.list(PROJECT, FLOW))).toEqual([["attempt.1", "whole", "explore", 3]]);
  });
});

describe("recordings turned off", () => {
  it("records nothing and saves nothing, and says which layer turned it off", async () => {
    const { owner } = await service();
    await AutomationStudioOfflineSettingsBinding.of(owner).panel.setProject(PROJECT, { recordings: false });
    const { offline, midway } = await attemptOn(owner, { steps: 2, path: "explore", attemptId: "attempt.off" });
    expect(offline.settings.recordings).toEqual({ value: false, setBy: "project" });
    expect(offline.settings.offlineEngine).toEqual({ value: true, setBy: "default" });
    expect(midway).toBeUndefined();
    expect(await automationStudioFlowRecordingsOf(owner).list(PROJECT, FLOW)).toEqual([]);
  });
});

describe("saving", () => {
  it("keeps one recording when the same one is saved twice, and stores page states recordings share once", async () => {
    const { owner, pool } = await service();
    // A large page state, the same in both recordings: far above the inline threshold, so it is chunked.
    const page = Array.from({ length: 4000 }, (_, index) => `row ${index} of the same listing`).join("; ");
    await attemptOn(owner, { steps: 1, path: "explore", attemptId: "attempt.a", extra: () => ({ page }) });
    await attemptOn(owner, { steps: 1, path: "explore", attemptId: "attempt.b", extra: () => ({ page }) });
    const store = automationStudioFlowRecordingsOf(owner);
    const [first, second] = await store.list(PROJECT, FLOW);
    await store.save(PROJECT, FLOW, first!);
    expect(await store.list(PROJECT, FLOW)).toHaveLength(2);

    const traces = await AutomationStudioProjectGatewayTraceStore.open({ pool, projectId: PROJECT });
    try {
      const one = await traces.measureTrace(first!.recordingId);
      const two = await traces.measureTrace(second!.recordingId);
      const both = await traces.measureTraceChunks([first!.recordingId, second!.recordingId]);
      expect(one.chunkedEvents).toBeGreaterThan(0);
      expect(two.sharedChunks).toBeGreaterThan(0);
      // Stored once: the two together hold fewer bytes of chunks than each counted on its own.
      expect(both.storedChunkBytes).toBeLessThan(one.storedChunkBytes + two.storedChunkBytes);
    } finally {
      await traces.close();
    }
  });

  it("refuses a recording that carries no trace", async () => {
    const { owner } = await service();
    const bare: AutomationStudioFlowRecording = { recordingId: "recording.bare", attemptId: "attempt.x", at: 1, route: "explore", place: "", way: "whole", operations: [] };
    await expect(automationStudioFlowRecordingsOf(owner).save(PROJECT, FLOW, bare)).rejects.toThrow(/carries no trace/u);
    expect(await automationStudioFlowRecordingsOf(owner).list(PROJECT, FLOW)).toEqual([]);
  });
});

describe("replacing", () => {
  it("deletes the old recording and its trace, and notes why and by which", async () => {
    const { owner, pool } = await service();
    await attemptOn(owner, { steps: 1, path: "explore", attemptId: "attempt.old" });
    await attemptOn(owner, { steps: 2, path: "run_flow_then_repair", attemptId: "attempt.new" });
    const store = automationStudioFlowRecordingsOf(owner);
    const [old, replacement] = await store.list(PROJECT, FLOW);
    await store.replace(PROJECT, FLOW, old!.recordingId, replacement!.recordingId, "the site's checkout changed");
    expect((await store.list(PROJECT, FLOW)).map((recording) => recording.recordingId)).toEqual([replacement!.recordingId]);
    expect(await store.notes(PROJECT, FLOW)).toEqual([{ recordingId: old!.recordingId, replacedBy: replacement!.recordingId, reason: "the site's checkout changed", at: expect.any(Number) }]);
    const traces = await AutomationStudioProjectGatewayTraceStore.open({ pool, projectId: PROJECT });
    try {
      expect(await traces.readManifest(old!.recordingId)).toBeUndefined();
      expect(await traces.readManifest(replacement!.recordingId)).toBeDefined();
    } finally {
      await traces.close();
    }
    // Again by the same recording: nothing more to do. By another, or of one the Flow never kept: refused.
    await store.replace(PROJECT, FLOW, old!.recordingId, replacement!.recordingId, "the site's checkout changed");
    await expect(store.replace(PROJECT, FLOW, old!.recordingId, "recording.other", "again")).rejects.toThrow(/already replaced/u);
    await expect(store.replace(PROJECT, FLOW, "recording.never", replacement!.recordingId, "gone")).rejects.toThrow(/not one of this Flow's recordings/u);
    await expect(store.replace(PROJECT, FLOW, replacement!.recordingId, "recording.other", " ")).rejects.toThrow(/reason/u);
  });
});
