// @fluxiq-test-group real-sql
// A Flow's recordings (t1114 B10a) in a real project database: an attempt that explored has its
// recording saved with its Flow and read back whole; one whose saved Flow held saves none; the
// settings off record and save nothing; saving twice keeps one; page states recordings share are
// stored once; replacing deletes the old recording and its trace and notes why.
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { AutomationStudioTaskAttemptPath } from "@fluxiq/contracts/automation";
import { admitClientGatewayTraceForMatching, CLIENT_GATEWAY_PROTOCOL_VERSION, CLIENT_GATEWAY_TRACE_CAPTURE_BOUNDARY_VERSION, CLIENT_GATEWAY_TRACE_SCHEMA_VERSION } from "../../../../../client-gateway/index.ts";
import { AutomationStudioProjectDatabasePool, AutomationStudioProjectGatewayTraceStore } from "../../../../persistence/automation/index.ts";
import { AutomationStudioGatewayTraceAttemptRecordings } from "../../../../../runtime/recording/gateway-trace/attempt-recording/index.ts";
import { SCRIPTED_ACTION, scriptedGatewayRun } from "../../../../../runtime/recording/gateway-trace/attempt-recording/tests/scripted-gateway.ts";
import { AutomationStudioGatewayTraceServicePools } from "../../../../../runtime/recording/gateway-trace/wiring/index.ts";
import { AutomationStudioOfflineSettingsBinding } from "../../offline-settings/index.ts";
import { automationStudioFlowRecordingAttempt, automationStudioFlowRecordingsOf, AutomationStudioFlowRecordingTraces, type AutomationStudioAnswerFirstOfflineInput, type AutomationStudioFlowRecording } from "../index.ts";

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
async function attemptOn(owner: object, input: { steps: number; path: AutomationStudioTaskAttemptPath; attemptId: string; extra?: (index: number) => Record<string, string> }) {
  const recordings = new AutomationStudioGatewayTraceAttemptRecordings();
  let seen: { offline: AutomationStudioAnswerFirstOfflineInput; midway: AutomationStudioFlowRecording | undefined } | undefined;
  const answer = await automationStudioFlowRecordingAttempt({ owner, projectId: PROJECT, flowId: FLOW, buildId: `build.${input.attemptId}`, place: "https://shop.example/start", traceStateDomain: undefined, recordings, now: () => ++clock }, async (offline) => {
    await scriptedGatewayRun({ steps: input.steps, trace: recordings.gatewaySource(undefined), ...(input.extra ? { extra: input.extra } : {}) });
    seen = { offline, midway: offline.currentRecording() };
    return { attempt: { attemptId: input.attemptId, path: input.path } };
  });
  return { answer, offline: seen!.offline, midway: seen!.midway };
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
    const { offline, midway } = await attemptOn(owner, { steps: 3, path: "explore", attemptId: "attempt.1" });
    expect(offline.settings).toEqual({ recordings: { value: true, setBy: "default" }, offlineEngine: { value: true, setBy: "default" } });
    expect(offline.traceStateDomain).toBeUndefined();
    // While the attempt ran, its recording so far: named by its build until the attempt ends.
    expect(midway).toMatchObject({ attemptId: "build.attempt.1", route: "explore", place: "https://shop.example/start" });
    expect(midway?.operations).toHaveLength(3);
    expect(await admittedOperations(midway!)).toHaveLength(3);

    const kept = await automationStudioFlowRecordingsOf(owner).list(PROJECT, FLOW);
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ recordingId: midway!.recordingId, attemptId: "attempt.1", route: "explore", place: "https://shop.example/start" });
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
    const bare: AutomationStudioFlowRecording = { recordingId: "recording.bare", attemptId: "attempt.x", at: 1, route: "explore", place: "", operations: [] };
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
