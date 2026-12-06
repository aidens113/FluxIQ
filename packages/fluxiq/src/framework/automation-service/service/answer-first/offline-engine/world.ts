// What a Flow run in the offline engine runs in (t1114, I-7): the service's own Flow, registry and
// node runtime, with everything that could reach the world or the project's records replaced.
//
// - **A gateway of its own.** The state engine stands in for the client as a session attached to a
//   gateway (`../../offline-trial/matcher-session.ts`). Here that gateway and the runtime service
//   the run dispatches through are made for the engine alone and closed after it: no live client is
//   ever connected to them, so no command can reach one, whatever the run sends. Inside the trace
//   environment's channel scope, a command on any other gateway is refused besides
//   (`client-gateway/service/channel-scope/admission.ts`).
// - **A domain's own acts on that gateway.** A domain whose acts Core itself sends to its client
//   (an environment, which finds each target by identity in the client's view) gives the engine
//   their runtime adapter over this gateway (`acts`, `runtime/automation-runtimes/offline-acts/`).
//   It is registered on the run's own runtime service, so the run's acts reach the recording, not
//   the instance's live client, through the same dispatcher a live replay uses.
// - **No host runtime.** A host node acts on the machine Core runs on; the engine never acts, so a
//   step that needs one fails here and says so.
// - **The captures a recording names, read and never written.** Rows its client streamed when it was
//   made are the project's own captures: an answer that names them is verified against the project's
//   receipts, and nothing is ever written through this gateway.
// - **Rows to a throwaway sink.** What the run puts out is counted per node for the answer and then
//   dropped with the run: nothing reaches the project's datasets.
// - **Sessions in memory.** The run's runtime sessions are never written, so no run appears in the
//   project's history.
// - **A judge that calls no model.** The state trial reads no judge (`../../offline-trial/state/run.ts`).
// - **No trial reads.** Reading the end view or a way out's handle would ask the domain about the
//   target as it stands; the engine asks nothing of it.

import { randomUUID } from "node:crypto";
import { ClientGatewayService } from "../../../../../client-gateway/index.ts";
import type { JsonObject } from "../../../../../core/index.ts";
import type { AutomationStudioRuntimeSession } from "../../../../../flows/authoring/model/index.ts";
import { ClientGatewayRuntimeTransport, RuntimeService } from "../../../../../runtime/index.ts";
import { runAutomationStudioDetachedCandidate } from "../../../../../runtime/flow-authoring/bootstrap/verification/index.ts";
import { AutomationStudioGatewayTraceRecordingInputs } from "../../../../../runtime/recording/gateway-trace/index.ts";
import { AutomationStudioChannelScope } from "../../../environment/index.ts";
import type { AutomationStudioRecordBatch } from "../../../executor/index.ts";
import type { AutomationStudioOfflineEngineActsBound } from "../../../../../runtime/automation-runtimes/index.ts";
import type { AutomationStudioNodeRegistry, AutomationStudioNodeRegistryResolution } from "../../../nodes/index.ts";
import type { AutomationStudioCandidateTrialPorts } from "../../candidate-trial/index.ts";
import type { AutomationStudioRunDatasets } from "../../datasets/index.ts";
import type { AutomationStudioOfflineTrialGateway } from "../../offline-trial/index.ts";
import { automationStudioRunGraphOptions, automationStudioSubflowGraphSource } from "../../runtime-session/index.ts";
import type { AutomationStudioServiceTrialCollaborators } from "../../trial-ports/index.ts";

type Detached = Awaited<ReturnType<typeof runAutomationStudioDetachedCandidate>>;

/** What one simulated run left: the detached run's own answer, and the rows each node put out. */
export type AutomationStudioAnswerFirstOfflineRunSeen = {
  executed?: Detached | undefined;
  rowsByNode: Map<string, number>;
};

/** Where the engine runs a Flow: the gateway its recorded client attaches to, the ports of one simulated run, and its end. */
export type AutomationStudioAnswerFirstOfflineWorld = {
  gateway: AutomationStudioOfflineTrialGateway;
  ports(seen: AutomationStudioAnswerFirstOfflineRunSeen): AutomationStudioCandidateTrialPorts;
  close(): Promise<void>;
};

export type AutomationStudioAnswerFirstOfflineWorldInput = {
  collaborators: Pick<AutomationStudioServiceTrialCollaborators, "getFlow" | "dependencyDigest" | "catalogue" | "executor" | "partLibrary"> & {
    /** Where the captures a recording names are kept; its receipts are read and nothing else. */
    runDatasets(): Pick<AutomationStudioRunDatasets, "datasetCaptureReader">;
  };
  projectId: string;
  flowId: string;
  sourceInstructionIds: readonly string[];
  startLocation?: string | undefined;
  registry: AutomationStudioNodeRegistry;
  resolution: AutomationStudioNodeRegistryResolution;
  deniedEvidenceKeys?: readonly string[] | undefined;
  observedStateKeys?: readonly string[] | undefined;
  /** Non-secret Flow inputs for the recorded run; omitted when the recording carries none. */
  inputs?: Readonly<Record<string, unknown>> | undefined;
  /** The domain's acts on the world's own gateway, for a domain whose acts Core itself sends (header). */
  acts?: ((gateway: ClientGatewayService) => AutomationStudioOfflineEngineActsBound) | undefined;
};

/** The judge's answer: never asked of a model, and never read by the state trial. */
const NOT_JUDGED = Object.freeze({ verdict: "not_judged" as const, why: "the offline engine judges by its recordings, never by a model", spent: Object.freeze({ inputTokens: 0, outputTokens: 0, totalTokens: 0, estimatedCostUsd: 0, calls: 0 }) });

/** The world for one engine run over `input`'s Flow (header). Close it when the run ends, however it ends. */
export function automationStudioAnswerFirstOfflineWorld(input: AutomationStudioAnswerFirstOfflineWorldInput): AutomationStudioAnswerFirstOfflineWorld {
  const { collaborators, projectId, flowId } = input;
  const captureReader = collaborators.runDatasets().datasetCaptureReader(projectId);
  const gateway = new ClientGatewayService({
    channelScope: AutomationStudioChannelScope.gatewaySource,
    datasetCaptures: { owner: () => undefined, open: async () => { throw new Error("capture.storage_failed"); }, recorded: (captureId) => captureReader.getReceipt(captureId) }
  });
  const runtimeService = new RuntimeService();
  runtimeService.registerTransport(new ClientGatewayRuntimeTransport({ gateway }));
  const acts = input.acts?.(gateway);
  if (acts) runtimeService.registerAdapter(acts.adapter);
  const executor = collaborators.executor();
  const domainId = executor.io?.domainId ?? undefined;
  const ports = (seen: AutomationStudioAnswerFirstOfflineRunSeen): AutomationStudioCandidateTrialPorts => {
    const batches = new Map<string, AutomationStudioRecordBatch[]>();
    return {
      projectId, flowId, sourceInstructionIds: [...input.sourceInstructionIds], startLocation: input.startLocation, registry: input.registry, resolution: input.resolution,
      parentFlow: () => collaborators.getFlow(projectId, flowId),
      currentBaseDigest: () => collaborators.dependencyDigest(projectId, flowId),
      snapshots: () => collaborators.catalogue().listPublishedFlowSnapshots(),
      deprecatedPublicationIds: async () => (await collaborators.catalogue().listFlowPublicationRecords()).filter((record) => record.status === "deprecated").map((record) => `${record.flowId}@${record.version}`),
      openSession: async ({ runId, metadata }) => memorySession(projectId, flowId, runId, metadata),
      writeSession: async () => undefined,
      graphOptions: ({ runId, signal }) => {
        const kept: AutomationStudioRecordBatch[] = [];
        batches.set(runId, kept);
        const safeInputs = AutomationStudioGatewayTraceRecordingInputs.withoutRunSecrets(input.inputs);
        const options = automationStudioRunGraphOptions({
          signal, io: executor.io, nativeNodeRuntime: executor.nativeNodeRuntime, runtimeService, authorizedDomainIds: [],
          datasetCaptureReader: captureReader,
          ...(safeInputs === undefined ? {} : { inputs: safeInputs }),
          onRecordBatch: (batch) => {
            kept.push(batch);
            seen.rowsByNode.set(batch.nodeId, (seen.rowsByNode.get(batch.nodeId) ?? 0) + batch.rows.length);
            return { runId, datasetId: batch.datasetId, nodeIds: [batch.nodeId], schemaDigest: "0".repeat(64), recordCount: batch.rows.length, truncated: false, invalidCount: 0, updatedAt: Date.now() };
          }
        });
        // A step that pins a saved part runs what a real run would (`../../trial-ports/environment.ts`).
        const library = collaborators.partLibrary?.(projectId, flowId);
        return library ? { ...options, subflowGraphs: automationStudioSubflowGraphSource({ subflows: [], parentFlowId: flowId, loadGraph: async () => undefined, representationOf: () => undefined, library }) } : options;
      },
      processDatasets: async () => undefined,
      recordSets: async (runId) => (batches.get(runId) ?? []).map((batch) => ({
        summary: { runId, datasetId: batch.datasetId, nodeIds: [batch.nodeId], schemaDigest: "0".repeat(64), recordCount: batch.rows.length, truncated: false, invalidCount: 0, updatedAt: Date.now() },
        rows: batch.rows
      })),
      judge: async () => structuredClone(NOT_JUDGED),
      deniedEvidenceKeys: [...(input.deniedEvidenceKeys ?? [])],
      ...(input.observedStateKeys?.length ? { observedStateKeys: [...input.observedStateKeys] } : {}),
      domainReadings: executor.nativeNodeRuntime?.getTargetHooks(domainId) ?? {},
      execute: async (run) => {
        const result = await runAutomationStudioDetachedCandidate(run);
        seen.executed = result;
        return result;
      },
      newRunId: () => `offline.${randomUUID()}`
    };
  };
  return {
    gateway, ports,
    close: async () => {
      acts?.close();
      await gateway.close();
    }
  };
}

/** A runtime session that lives only as long as the simulated run: never stored (header). */
function memorySession(projectId: string, flowId: string, runId: string, metadata: JsonObject): AutomationStudioRuntimeSession {
  return { schemaVersion: "0.1", runId, projectId, targetKind: "flow", targetId: flowId, flowId, status: "queued", queuedAt: Date.now(), flow: { flowId } as AutomationStudioRuntimeSession["flow"], metadata };
}
