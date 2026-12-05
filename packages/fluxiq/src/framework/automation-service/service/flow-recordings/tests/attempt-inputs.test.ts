// @fluxiq-test-group real-sql
// Flow recording input persistence: non-secret inputs captured on an attempt are stored in the
// sealed trace manifest across ProjectFlowRecordings and carried-on segments, while run secrets
// and credential-shaped fields never persist in clear.

import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AutomationStudioProjectDatabasePool, AutomationStudioProjectGatewayTraceStore } from "../../../../persistence/automation/index.ts";
import { AutomationStudioGatewayTraceAttemptRecordings } from "../../../../../runtime/recording/gateway-trace/attempt-recording/index.ts";
import { scriptedGatewayRun } from "../../../../../runtime/recording/gateway-trace/attempt-recording/tests/scripted-gateway.ts";
import { AutomationStudioGatewayTraceServicePools } from "../../../../../runtime/recording/gateway-trace/wiring/index.ts";
import { runWithAutomationStudioRunSecrets } from "../../../../../runtime/run-secrets/index.ts";
import { automationStudioFlowRecordingAttempt, automationStudioFlowRecordingNoteInputs, automationStudioFlowRecordingsOf, AutomationStudioFlowRecordingTraces } from "../index.ts";

const PROJECT = "project.recording-inputs";
const FLOW = "flow.recording-inputs";
const SECRET = "very-secret-passphrase-42";

const cleanups: (() => Promise<void>)[] = [];
let clock = 1_800_000_000_000;

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function createServiceOwner() {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), "fluxiq-recording-inputs-"));
  const pool = new AutomationStudioProjectDatabasePool({ rootDir });
  cleanups.push(async () => {
    await pool.closeAll();
    await rm(rootDir, { recursive: true, force: true });
  });
  const owner = {};
  AutomationStudioGatewayTraceServicePools.adopt(owner, pool, () => undefined);
  return { owner, pool };
}

describe("flow recording non-secret input persistence", () => {
  it("persists non-secret inputs in the sealed trace manifest and excludes secret values", async () => {
    const { owner, pool } = await createServiceOwner();
    const attemptRecordings = new AutomationStudioGatewayTraceAttemptRecordings();

    await runWithAutomationStudioRunSecrets({ apiKey: SECRET }, () => automationStudioFlowRecordingAttempt(
      { owner, projectId: PROJECT, flowId: FLOW, buildId: "build.1", place: "orders", traceStateDomain: undefined, recordings: attemptRecordings, now: () => ++clock },
      async (offline, identify) => {
        const attempt = { attemptId: "attempt.1", path: "explore" as const, status: "achieved" as const };
        identify(() => attempt);
        automationStudioFlowRecordingNoteInputs(offline, { amount: 12.5, note: "partial", apiKey: SECRET, leaked: `hdr ${SECRET}` });
        await scriptedGatewayRun({ steps: 2, trace: attemptRecordings.gatewaySource(undefined), extra: () => ({ auth: SECRET, amount: "12.5" }) });
        return { attempt };
      }
    ));

    const listed = await automationStudioFlowRecordingsOf(owner).list(PROJECT, FLOW);
    expect(listed).toHaveLength(1);
    expect(listed[0]!.inputs).toEqual({ amount: 12.5, note: "partial" });

    const source = await AutomationStudioFlowRecordingTraces.traceOf(listed[0]!);
    expect(source).toBeDefined();
    const traceStore = await AutomationStudioProjectGatewayTraceStore.open({ pool, projectId: PROJECT });
    cleanups.push(() => traceStore.close());
    const manifest = await traceStore.readManifest(source!.traceId);
    const events = await traceStore.readEventRange(source!.traceId, 1, Number.MAX_SAFE_INTEGER);
    expect(JSON.stringify(manifest)).not.toContain(SECRET);
    expect(JSON.stringify(events)).not.toContain(SECRET);
    expect(JSON.stringify(listed[0])).not.toContain(SECRET);
  });

  it("keeps recorded non-secret inputs when an interrupted attempt is carried on", async () => {
    const { owner } = await createServiceOwner();
    const attemptRecordings = new AutomationStudioGatewayTraceAttemptRecordings();

    await automationStudioFlowRecordingAttempt(
      { owner, projectId: PROJECT, flowId: FLOW, buildId: "build.part", place: "orders", traceStateDomain: undefined, recordings: attemptRecordings, now: () => ++clock },
      async (offline, identify) => {
        const attempt = { attemptId: "attempt.carry", path: "explore" as const, status: "waiting_for_person" as const };
        identify(() => attempt);
        automationStudioFlowRecordingNoteInputs(offline, { amount: 9.75 });
        await scriptedGatewayRun({ steps: 1, trace: attemptRecordings.gatewaySource(undefined) });
        return { attempt };
      }
    );

    await automationStudioFlowRecordingAttempt(
      {
        owner,
        projectId: PROJECT,
        flowId: FLOW,
        buildId: "build.cont",
        place: "orders",
        traceStateDomain: undefined,
        recordings: attemptRecordings,
        carriedOn: { projectId: PROJECT, flowId: FLOW, attemptId: "attempt.carry", opened: false, before: { attempt: { liveSteps: 1, path: "explore" } }, acts: undefined },
        now: () => ++clock
      },
      async (_offline, identify) => {
        const attempt = { attemptId: "attempt.carry", path: "explore" as const, status: "achieved" as const };
        identify(() => attempt);
        await scriptedGatewayRun({ steps: 1, trace: attemptRecordings.gatewaySource(undefined) });
        return { attempt };
      }
    );

    const listed = await automationStudioFlowRecordingsOf(owner).list(PROJECT, FLOW);
    expect(listed).toHaveLength(1);
    expect(listed[0]!.way).toBe("whole");
    expect(listed[0]!.inputs).toEqual({ amount: 9.75 });
  });
});
