// Test support for the offline engine: two real recordings, made by a scripted client through the
// production gateway, executor and trace tap (`../../../offline-trial/tests/offline-harness.ts`),
// of a list that is there at once in one and loads late in the other, and the Flows to run on them.
// A list of rows is none of the Lab's realistic scenarios.

import type { ClientGatewayTraceOperation, ClientGatewayTraceRecordedPayload, ClientGatewayTraceStateDomain } from "../../../../../../client-gateway/index.ts";
import type { JsonObject } from "../../../../../../core/index.ts";
import type { AutomationStudioFlowBootstrapIssueLocator } from "../../../../../../runtime/flow-authoring/bootstrap/index.ts";
import { validateAutomationStudioFlowBootstrapPlan, type AutomationStudioFlowBootstrapNode, type AutomationStudioFlowBootstrapPlan } from "../../../../../../runtime/flow-authoring/bootstrap/plan/index.ts";
import type { AutomationStudioFlowCandidate } from "../../../../../../runtime/flow-authoring/bootstrap/candidate/index.ts";
import type { AutomationStudioFlowDraftStep } from "../../../../../../runtime/flow-authoring/draft/index.ts";
import type { AutomationStudioFlowRecording } from "../../../flow-recordings/index.ts";
import { offlineHarness, READ, RECORD_OUTPUT, ROWS, type OfflineHarness } from "../../../offline-trial/tests/offline-harness.ts";
import { automationStudioAnswerFirstOfflineWorld, type AutomationStudioAnswerFirstOfflineEngineInput } from "../index.ts";

const payloadOf = (answer: ClientGatewayTraceRecordedPayload | null): { rows?: unknown } => (answer?.payload ?? {}) as { rows?: unknown };

/** The example domain's half of the state engine: one read, no position, rows by value (as `offline-trial/state/tests/run.test.ts`). */
export const EXAMPLE_DOMAIN: ClientGatewayTraceStateDomain = {
  normalisations: [{ id: "none", why: "the example read has one form" }],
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

/** A Flow that reads the list `reads` times, then keeps the rows priced above 10: step 1 is the first read, the keep the last step. */
export function flowOf(reads: number, harness: OfflineHarness): { candidate: AutomationStudioFlowCandidate; locator: AutomationStudioFlowBootstrapIssueLocator; steps: AutomationStudioFlowDraftStep[] } {
  const edge = (key: string, from: string, fromPort: string, to: string, toPort: string) => ({ key, source: { nodeKey: from, portId: fromPort }, target: { nodeKey: to, portId: toPort } });
  const readKeys = Array.from({ length: reads }, (_, index) => `read${index + 1}`);
  const nodes: AutomationStudioFlowBootstrapNode[] = [
    { key: "start", definitionId: "builtin.control.start", definitionVersion: "1.0.0" },
    ...readKeys.map((key): AutomationStudioFlowBootstrapNode => ({ key, definitionId: "builtin.policy.action", definitionVersion: "1.0.0", parameters: { outputId: READ, parameters: { query: "lamps" }, recordOutput: RECORD_OUTPUT }, consequences: [] })),
    { key: "keep", definitionId: "builtin.data.filter-list", definitionVersion: "1.0.0", parameters: { path: "price", operator: "greater-than", value: 10 } }
  ];
  const chain = ["start", ...readKeys, "keep"];
  const edges = chain.slice(1).map((key, index) => edge(`go${index}`, chain[index]!, "success", key, "in"));
  edges.push(edge("rows", readKeys.at(-1)!, "records", "keep", "items"));
  const plan: AutomationStudioFlowBootstrapPlan = { schemaVersion: "0.1", router: { name: "route", rules: [], fallback: { kind: "subflow", targetSubflowKey: "primary" } }, subflows: [{ key: "primary", name: "Primary", role: "primary", nodes, edges }] };
  const validation = validateAutomationStudioFlowBootstrapPlan({ plan, resolution: harness.ports.resolution, registry: harness.ports.registry! });
  if (!validation.validated) throw new Error(`fixture plan did not validate: ${validation.issues.map((issue) => issue.code).join(", ")}`);
  const digest = String(reads).repeat(64).slice(0, 64);
  const candidate: AutomationStudioFlowCandidate = { revision: 1, digest, baseDependencyDigest: "base", status: "draft", summary: `Read ${reads} times and keep rows`, buildPlan: validation.validated, changedPaths: ["plan"] };
  const locator: AutomationStudioFlowBootstrapIssueLocator = { paths: {}, edges: {}, subflows: {}, rules: {}, lines: [], nodes: Object.fromEntries(chain.slice(1).map((key, index) => [`0.${index + 1}`, { step: key, draftStep: index + 1 }])) };
  const steps = chain.slice(1).map((key, index) => ({ position: index + 1, id: `step.${key}`, input: {} as JsonObject }) as unknown as AutomationStudioFlowDraftStep);
  return { candidate, locator, steps };
}

/** Two recordings of one place: `ready`, a list there at the first read; `late`, one that read empty first and full the second time. Each in its own harness's store. */
export async function twoRecordings() {
  // One after the other: a harness installs its own trace episodes, so each records while it is the one installed.
  const ready = await offlineHarness();
  const readyTrace = await ready.recordLive(flowOf(1, ready).candidate);
  const late = await offlineHarness((_parameters, occurrence) => ({ delayMs: 2, status: "succeeded", payload: { rows: occurrence === 1 ? [] : structuredClone([...ROWS]) } }));
  const lateTrace = await late.recordLive(flowOf(2, late).candidate);
  const recording = (recordingId: string, at: number): AutomationStudioFlowRecording => ({ recordingId, attemptId: `attempt.${recordingId}`, at, route: "explore", place: "list", way: "whole", operations: [] });
  const recordings = { ready: recording("recording.ready", 1), late: recording("recording.late", 2) };
  const sources = new Map([[recordings.ready, { store: ready.store, traceId: readyTrace.traceId }], [recordings.late, { store: late.store, traceId: lateTrace.traceId }]]);
  const sourceOf = async (each: AutomationStudioFlowRecording) => sources.get(each) ?? { why: "no trace" };
  const liveCommands = () => ready.live.commands().length + late.live.commands().length;
  const close = async (): Promise<void> => {
    await late.close();
    await ready.close();
  };
  return { ready, late, recordings, sourceOf, liveCommands, close };
}

/** The engine's input for `reads` reads against both recordings, both confirmed, in a world over `harness`'s registry and node runtime. */
export function engineInputOf(harness: OfflineHarness, fixture: Awaited<ReturnType<typeof twoRecordings>>, reads: number): AutomationStudioAnswerFirstOfflineEngineInput {
  const flow = flowOf(reads, harness);
  return {
    candidate: flow.candidate,
    candidateId: "candidate.offline-engine",
    assembly: { buildPlan: flow.candidate.buildPlan, locator: flow.locator },
    steps: flow.steps,
    recordings: [fixture.recordings.ready, fixture.recordings.late].map((recording) => ({ recording, reference: "judged_yes" as const, current: false })),
    sourceOf: fixture.sourceOf,
    domain: EXAMPLE_DOMAIN,
    world: () => automationStudioAnswerFirstOfflineWorld({
      collaborators: {
        getFlow: async () => await harness.ports.parentFlow(),
        dependencyDigest: async () => "base",
        runDatasets: () => ({ datasetCaptureReader: () => ({ getReceipt: async () => null, async *chunks() {} }) }),
        catalogue: () => ({ listPublishedFlowSnapshots: async () => [], listFlowPublicationRecords: async () => [] }),
        executor: () => ({ io: { io: harness.io, domainId: "example" }, runtimeService: harness.runtimeService, nativeNodeRuntime: undefined, hostRuntime: undefined })
      },
      projectId: harness.ports.projectId, flowId: harness.ports.flowId, sourceInstructionIds: ["instruction"], registry: harness.ports.registry!, resolution: harness.ports.resolution
    }),
    signal: new AbortController().signal
  };
}
