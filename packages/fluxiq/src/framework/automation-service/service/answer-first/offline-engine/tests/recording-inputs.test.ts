// Candidate Flow inputs during offline replay: each recording replays with its own recorded
// non-secret inputs, falling back to the current attempt's non-secret inputs only when a
// recording carries none, while secret inputs stay memory-bound and never persist in clear.

import { afterEach, describe, expect, it } from "vitest";
import type { ClientGatewayTraceOperation, ClientGatewayTraceRecordedPayload, ClientGatewayTraceStateDomain } from "../../../../../../client-gateway/index.ts";
import type { JsonObject } from "../../../../../../core/index.ts";
import type { AutomationStudioFlowBootstrapIssueLocator } from "../../../../../../runtime/flow-authoring/bootstrap/index.ts";
import type { AutomationStudioFlowCandidate } from "../../../../../../runtime/flow-authoring/bootstrap/candidate/index.ts";
import { validateAutomationStudioFlowBootstrapPlan, type AutomationStudioFlowBootstrapNode, type AutomationStudioFlowBootstrapPlan } from "../../../../../../runtime/flow-authoring/bootstrap/plan/index.ts";
import type { AutomationStudioFlowDraftStep } from "../../../../../../runtime/flow-authoring/draft/index.ts";
import { automationStudioGatewayTraceSecretInputsBound } from "../../../../../../runtime/recording/gateway-trace/index.ts";
import { AutomationStudioGatewayTraceAttemptRecordings, automationStudioGatewayTraceClosedCopy } from "../../../../../../runtime/recording/gateway-trace/attempt-recording/index.ts";
import { scriptedGatewayRun } from "../../../../../../runtime/recording/gateway-trace/attempt-recording/tests/scripted-gateway.ts";
import { runWithAutomationStudioRunSecrets } from "../../../../../../runtime/run-secrets/index.ts";
import { automationStudioFlowRecordingAttempt, automationStudioFlowRecordingsOf, AutomationStudioFlowRecordingTraces, type AutomationStudioFlowRecording } from "../../../flow-recordings/index.ts";
import { offlineHarness, READ, RECORD_OUTPUT, type OfflineHarness } from "../../../offline-trial/tests/offline-harness.ts";
import { automationStudioAnswerFirstOfflineExecutor, automationStudioAnswerFirstOfflineWorld, runAutomationStudioAnswerFirstOfflineEngine } from "../index.ts";

const RECORDED_QUERY = "lamps-run-1";
const CURRENT_QUERY = "chairs-run-5";
const SECRET_1 = "secret-token-run-1";
const SECRET_2 = "secret-token-run-2";
const CREDENTIAL_TEXT = "sk-proj1234567890abcdef123456";

const payloadOf = (answer: ClientGatewayTraceRecordedPayload | null): { rows?: unknown } => (answer?.payload ?? {}) as { rows?: unknown };

const DOMAIN: ClientGatewayTraceStateDomain = {
  normalisations: [],
  labelCall: () => "read",
  pageMoveForm: () => "absolute",
  canonicalKey: (operation: ClientGatewayTraceOperation) => JSON.stringify(operation.compared),
  siblingKey: (operation: ClientGatewayTraceOperation) => JSON.stringify(operation.compared),
  waitMs: () => null,
  readAnswer: (answer) => ({
    outcome: answer?.status === "succeeded" ? "succeeded" : "failed",
    position: "here",
    rows: Array.isArray(payloadOf(answer).rows) ? (payloadOf(answer).rows as readonly unknown[]).map((row) => JSON.stringify(row)) : null,
    timedOut: false,
    lost: false
  }),
  isOneTimeLayerAct: () => false,
  handleScope: () => (operation) => operation,
  unansweredCall: () => ({ status: "succeeded", payload: { rows: [] } }),
  computeRead: () => null,
  recordedAnswerFits: () => true
};

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function stateBoundFlow(harness: OfflineHarness, parameters: JsonObject): {
  candidate: AutomationStudioFlowCandidate;
  locator: AutomationStudioFlowBootstrapIssueLocator;
  steps: AutomationStudioFlowDraftStep[];
} {
  const edge = (key: string, from: string, fromPort: string, to: string, toPort: string) => ({
    key,
    source: { nodeKey: from, portId: fromPort },
    target: { nodeKey: to, portId: toPort }
  });
  const nodes: AutomationStudioFlowBootstrapNode[] = [
    { key: "start", definitionId: "builtin.control.start", definitionVersion: "1.0.0" },
    { key: "read", definitionId: "builtin.policy.action", definitionVersion: "1.0.0", parameters: { outputId: READ, parameters, recordOutput: RECORD_OUTPUT }, consequences: [] },
    { key: "keep", definitionId: "builtin.data.filter-list", definitionVersion: "1.0.0", parameters: { path: "price", operator: "greater-than", value: 10 } }
  ];
  const edges = [
    edge("go", "start", "success", "read", "in"),
    edge("then", "read", "success", "keep", "in"),
    edge("rows", "read", "records", "keep", "items")
  ];
  const plan: AutomationStudioFlowBootstrapPlan = {
    schemaVersion: "0.1",
    router: { name: "route", rules: [], fallback: { kind: "subflow", targetSubflowKey: "primary" } },
    subflows: [{ key: "primary", name: "Primary", role: "primary", nodes, edges }]
  };
  const validation = validateAutomationStudioFlowBootstrapPlan({ plan, resolution: harness.ports.resolution, registry: harness.ports.registry! });
  if (!validation.validated) throw new Error(`fixture plan did not validate: ${validation.issues.map((issue) => issue.code).join(", ")}`);
  const candidate: AutomationStudioFlowCandidate = {
    revision: 1,
    digest: "1".repeat(64),
    baseDependencyDigest: "base",
    status: "draft",
    summary: "Read with state inputs",
    buildPlan: validation.validated,
    changedPaths: ["plan"]
  };
  const locator: AutomationStudioFlowBootstrapIssueLocator = {
    paths: {},
    edges: {},
    subflows: {},
    rules: {},
    lines: [],
    nodes: { "0.1": { step: "read", draftStep: 1 }, "0.2": { step: "keep", draftStep: 2 } }
  };
  const steps = ["read", "keep"].map((key, index) => ({ position: index + 1, id: `step.${key}`, input: {} as JsonObject }) as unknown as AutomationStudioFlowDraftStep);
  return { candidate, locator, steps };
}

function collaboratorsOf(harness: OfflineHarness) {
  return {
    getFlow: async () => await harness.ports.parentFlow(),
    dependencyDigest: async () => "base",
    runDatasets: () => ({ datasetCaptureReader: () => ({ getReceipt: async () => null, async *chunks() {} }) }),
    catalogue: () => ({ listPublishedFlowSnapshots: async () => [], listFlowPublicationRecords: async () => [] }),
    executor: () => ({ io: { io: harness.io, domainId: "example" }, runtimeService: harness.runtimeService, nativeNodeRuntime: undefined, hostRuntime: undefined })
  };
}

describe("offline engine recording inputs", () => {
  it("replays a candidate Flow with $state using each recording's own recorded non-secret inputs and falls back only when absent", async () => {
    const recordedHarness = await offlineHarness();
    cleanups.push(() => recordedHarness.close());
    const recordedLive = stateBoundFlow(recordedHarness, { query: RECORDED_QUERY, auth: SECRET_1 });
    const traceOne = await runWithAutomationStudioRunSecrets({ apiKey: SECRET_1 }, () => recordedHarness.recordLive(recordedLive.candidate));

    const storeOne = await automationStudioGatewayTraceClosedCopy({
      store: recordedHarness.store,
      traceId: traceOne.traceId,
      asTraceId: "recording.run1",
      now: () => 1_800_000_000_001,
      recordingInputs: { query: RECORDED_QUERY }
    });

    const legacyHarness = await offlineHarness();
    cleanups.push(() => legacyHarness.close());
    const legacyLive = stateBoundFlow(legacyHarness, { query: CURRENT_QUERY, auth: SECRET_1 });
    const traceLegacy = await runWithAutomationStudioRunSecrets({ apiKey: SECRET_1 }, () => legacyHarness.recordLive(legacyLive.candidate));

    const recordings: AutomationStudioFlowRecording[] = [
      { recordingId: "recording.run1", attemptId: "attempt.1", at: 1, route: "explore", place: "list", way: "whole", operations: [], inputs: { query: RECORDED_QUERY } },
      { recordingId: "recording.manifest", attemptId: "attempt.2", at: 2, route: "explore", place: "list", way: "whole", operations: [] },
      { recordingId: "recording.legacy", attemptId: "attempt.3", at: 3, route: "explore", place: "list", way: "whole", operations: [] }
    ];
    const sources = new Map([
      [recordings[0]!, { store: storeOne, traceId: "recording.run1" }],
      [recordings[1]!, { store: storeOne, traceId: "recording.run1" }],
      [recordings[2]!, { store: legacyHarness.store, traceId: traceLegacy.traceId }]
    ]);

    const candidateFlow = stateBoundFlow(recordedHarness, {
      query: { $state: { path: "query", fallback: CURRENT_QUERY } },
      auth: { $state: { path: "apiKey", fallback: "stale-secret" } }
    });

    const report = await runWithAutomationStudioRunSecrets({ apiKey: SECRET_2 }, () => runAutomationStudioAnswerFirstOfflineEngine({
      candidate: candidateFlow.candidate,
      candidateId: "candidate.inputs",
      assembly: { buildPlan: candidateFlow.candidate.buildPlan, locator: candidateFlow.locator },
      steps: candidateFlow.steps,
      recordings: recordings.map((recording) => ({ recording, reference: "judged_yes" as const, current: false })),
      fallbackInputs: { query: CURRENT_QUERY, apiKey: "shadow-attempt" },
      sourceOf: async (recording) => {
        const source = sources.get(recording);
        return source === undefined ? { why: "no trace" } : await automationStudioGatewayTraceSecretInputsBound(source, { apiKey: SECRET_2 });
      },
      domain: DOMAIN,
      world: (_source, recording) => automationStudioAnswerFirstOfflineWorld({
        collaborators: collaboratorsOf(recordedHarness),
        projectId: recordedHarness.ports.projectId,
        flowId: recordedHarness.ports.flowId,
        sourceInstructionIds: ["instruction"],
        registry: recordedHarness.ports.registry!,
        resolution: recordedHarness.ports.resolution,
        ...(recording.inputs === undefined ? {} : { inputs: recording.inputs })
      }),
      signal: new AbortController().signal
    }));

    expect(report.recordings.map((entry) => [entry.recordingId, entry.status])).toEqual([
      ["recording.run1", "passed"],
      ["recording.manifest", "passed"],
      ["recording.legacy", "passed"]
    ]);
    expect(report).toMatchObject({ passed: 3, failed: 0, notRun: 0, verdict: "passed" });
  });

  it("never stores secret inputs or credential-shaped values in clear on recordings or manifests", async () => {
    const owner = {};
    const attemptRecordings = new AutomationStudioGatewayTraceAttemptRecordings();

    await runWithAutomationStudioRunSecrets({ apiKey: SECRET_1 }, () => automationStudioFlowRecordingAttempt(
      { owner, projectId: "project.sec", flowId: "flow.sec", buildId: "build.sec", place: "orders", traceStateDomain: undefined, recordings: attemptRecordings, now: () => 1_800_000_000_010 },
      async (offline, identify) => {
        const attempt = { attemptId: "attempt.sec", path: "explore" as const, status: "achieved" as const };
        identify(() => attempt);
        const execute = automationStudioAnswerFirstOfflineExecutor(
          { input: { owner, projectId: "project.sec", flowId: "flow.sec", caller: { inputs: { query: RECORDED_QUERY, apiKey: SECRET_1, tokenLeak: CREDENTIAL_TEXT, note: `token=${SECRET_1}` } }, offline } } as unknown as Parameters<typeof automationStudioAnswerFirstOfflineExecutor>[0],
          async () => ({ handled: false })
        );
        await execute({ callId: "c1", toolId: "other", value: {} });
        await scriptedGatewayRun({ steps: 1, trace: attemptRecordings.gatewaySource(undefined), extra: () => ({ query: RECORDED_QUERY, auth: SECRET_1 }) });
        return { attempt };
      }
    ));

    const kept = await automationStudioFlowRecordingsOf(owner).list("project.sec", "flow.sec");
    expect(kept).toHaveLength(1);
    expect(kept[0]!.inputs).toEqual({ query: RECORDED_QUERY });
    const source = await AutomationStudioFlowRecordingTraces.traceOf(kept[0]!);
    expect(source).toBeDefined();
    const manifest = await source!.store.readManifest(source!.traceId);
    const events = await source!.store.readEventRange(source!.traceId, 1, Number.MAX_SAFE_INTEGER);
    expect(JSON.stringify(manifest)).not.toContain(SECRET_1);
    expect(JSON.stringify(manifest)).not.toContain(CREDENTIAL_TEXT);
    expect(JSON.stringify(events)).not.toContain(SECRET_1);
    expect(JSON.stringify(kept[0])).not.toContain(SECRET_1);
    expect(JSON.stringify(kept[0])).not.toContain(CREDENTIAL_TEXT);
  });
});
