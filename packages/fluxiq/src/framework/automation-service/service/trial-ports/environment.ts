import type { AutomationStudioNodeRegistry, AutomationStudioNodeRegistryResolution } from "../../nodes/index.ts";
import { readRecordSets } from "../../../../runtime/result-verification/index.ts";
import type { AutomationStudioCandidateTrialPorts } from "../candidate-trial/index.ts";
import { automationStudioRunGraphOptions, automationStudioSubflowGraphSource } from "../runtime-session/index.ts";
import { runtimeSessionToFlowRunDetail } from "../summaries/index.ts";
import type { AutomationStudioServiceTrialCollaborators } from "./collaborators.ts";

// What every trial is run with, from the service's own collaborators (t340;
// trace plan P5): the parent Flow and its base digest, the catalogue's
// publications, a runtime session of its own, a run's executor options for its
// run id (with the run's dataset batches and conversation parking where the
// service has them), dataset processing and reads, and the run detail's action
// attempts. An answer-first attempt's Flow runs make theirs here
// (`../answer-first/flow-run/engine-of.ts`). No start hook runs before a trial:
// the candidate start hook went with the candidate and project modes (t1114).

/** What every trial is run with, from the service: the run, its session and its reads, without the judge. */
export type AutomationStudioServiceTrialEnvironment = Omit<AutomationStudioCandidateTrialPorts, "judge" | "execute" | "readEndView" | "clearedControlHandles" | "deniedEvidenceKeys">;

/** What a build's trial environment is made for: the build's Flow, instructions and start, its registry, and what the build adds. */
export type AutomationStudioServiceTrialEnvironmentInput = {
  projectId: string;
  flowId: string;
  sourceInstructionIds: readonly string[];
  startLocation?: string | undefined;
  registry: AutomationStudioNodeRegistry;
  resolution: AutomationStudioNodeRegistryResolution;
  /** The keys of a result that are a view of the target (the build's harness options'). */
  observedStateKeys?: readonly string[] | undefined;
};

/** The trial environment a build of `input`'s Flow runs every trial with, over `collaborators` (header). */
export function automationStudioServiceTrialEnvironment(collaborators: AutomationStudioServiceTrialCollaborators, input: AutomationStudioServiceTrialEnvironmentInput): AutomationStudioServiceTrialEnvironment {
  const { projectId, flowId } = input;
  const domainId = collaborators.binding()?.domainId ?? collaborators.executor().io?.domainId;
  return {
    ...(domainId !== undefined && collaborators.hostLeaseAuthority ? { leaseBinding: collaborators.hostLeaseAuthority.forDomain(domainId) } : {}),
    projectId, flowId, sourceInstructionIds: input.sourceInstructionIds, startLocation: input.startLocation, registry: input.registry, resolution: input.resolution,
    parentFlow: () => collaborators.getFlow(projectId, flowId),
    currentBaseDigest: () => collaborators.dependencyDigest(projectId, flowId),
    snapshots: () => collaborators.catalogue().listPublishedFlowSnapshots(),
    deprecatedPublicationIds: async () => (await collaborators.catalogue().listFlowPublicationRecords()).filter((record) => record.status === "deprecated").map((record) => `${record.flowId}@${record.version}`),
    openSession: ({ runId, metadata }) => collaborators.openRunSession({ projectId, flowId, runId, metadata }),
    writeSession: (session) => collaborators.writeRuntimeSession(projectId, session),
    graphOptions: ({ runId, signal }) => {
      const datasets = collaborators.runDatasets();
      const conversations = collaborators.conversations();
      const options = automationStudioRunGraphOptions({
        signal, ...collaborators.executor(), authorizedDomainIds: [],
        datasetCaptureReader: datasets.datasetCaptureReader(projectId),
        ...(datasets.available ? { onRecordBatch: datasets.recordBatchHandler(projectId, runId) } : {}),
        ...(conversations.available ? { parking: conversations.parkingPort({ projectId, subject: { kind: "run", id: runId } }) } : {})
      });
      // A step that pins a saved part runs what a real run would. This source answers a pin and nothing else, and a trial's own Subflows stay its own (`../../../../runtime/flow-authoring/bootstrap/verification/candidate-graphs.ts`).
      const library = collaborators.partLibrary?.(projectId, flowId);
      return library ? { ...options, subflowGraphs: automationStudioSubflowGraphSource({ subflows: [], parentFlowId: flowId, loadGraph: async () => undefined, representationOf: () => undefined, library }) } : options;
    },
    processDatasets: (runId) => collaborators.runDatasets().processEndedRunDatasets({ projectId, runId }),
    recordSets: (runId) => {
      const datasets = collaborators.runDatasets();
      return readRecordSets(datasets.available ? { listRunDatasets: (request) => datasets.listRunDatasetsForVerification(request), getRunDatasetPage: (request) => datasets.getRunDatasetPage(request) } : {}, projectId, runId);
    },
    actionAttempts: (session) => runtimeSessionToFlowRunDetail(session, projectId).actionAttempts,
    observedStateKeys: input.observedStateKeys,
    domainReadings: collaborators.executor().nativeNodeRuntime?.getTargetHooks(collaborators.executor().io?.domainId) ?? {}
  };
}
