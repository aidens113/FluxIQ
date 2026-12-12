// The FluxNode runner's surface (`docs/working/fluxnode-plan.md`, "FluxNode", N9): what the
// FluxNode HTTP API (`fluxiq/server`, `/api/fluxnode/v1`) calls, one method per endpoint. The
// bodies are the contracts' (`@fluxiq/contracts/fluxnode`); this adds only who is calling and
// how a refusal comes back. Stable for P2b: the runner implements it, the HTTP API consumes it.

import type {
  FluxNodeAnswerEventResponse,
  FluxNodeDeleteRecordingsRequest,
  FluxNodeDeleteRecordingsResponse,
  FluxNodeDescribeRecordingRequest,
  FluxNodeErrorCode,
  FluxNodeEventAnswer,
  FluxNodeExportFlowByIdRequest,
  FluxNodeExportFlowRequest,
  FluxNodeFlowExport,
  FluxNodeImportFlowRequest,
  FluxNodeImportFlowResponse,
  FluxNodeIssue,
  FluxNodeListRecordingsQuery,
  FluxNodeListRecordingsResponse,
  FluxNodeListRunsQuery,
  FluxNodeListRunsResponse,
  FluxNodeRecording,
  FluxNodeRegisterSpecRequest,
  FluxNodeRegisterSpecResponse,
  FluxNodeRunControl,
  FluxNodeRunEvent,
  FluxNodeRunEvidence,
  FluxNodeRunRequest,
  FluxNodeRunStateBody,
  FluxNodeStartRecordingRequest,
  FluxNodeStopRecordingRequest,
  FluxNodeStopRunRequest
} from "@fluxiq/contracts/fluxnode";

/**
 * Who a call acts as, under `FluxNodeRunner` rights, never an administrator (plan, K4 and K8):
 *
 * - **the local owner** in open mode, who sees and controls every run;
 * - **a person** signed in to the panel, through a paired client or with an API key (t1114 I-2), who sees and controls only
 *   the runs they started: any other run is refused as `unknown_run`, exactly as a run that does not exist,
 *   so another actor's run ids reveal nothing. Their model calls are paid by their own key
 *   (`actorUserId`, `actorSessionId`: the authenticated session, never one a request body named).
 */
export type FluxNodeCaller =
  | { principal: "owner"; policy: "FluxNodeRunner"; via: "open_mode" }
  | { principal: "person"; policy: "FluxNodeRunner"; via: "panel_session" | "paired_client" | "api_key"; actorUserId: string; actorSessionId: string };

/** A refused call: the contracts' error code, safe words, and where the body was wrong. */
export type FluxNodeServiceRefusal = {
  code: FluxNodeErrorCode;
  message: string;
  issues?: FluxNodeIssue[];
};

/** Every method answers this; a refusal is never a run ending (`FLUXNODE_RUN_STATUSES` are those). */
export type FluxNodeServiceOutcome<T> = { ok: true; value: T } | { ok: false; refusal: FluxNodeServiceRefusal };

/**
 * One method per endpoint. Bodies arrive already parsed by the contracts' schemas; the
 * service still checks what only it can (a registered name, inputs against a registered
 * spec, an event that waits, a run that has not ended, whose run it is).
 *
 * - `register`: POST specs. Idempotent by name and hash.
 * - `start`: POST runs. Returns as soon as the run is under way (`state: "running"`), or
 *   the stored state for a repeated `idempotencyKey`. The run goes on after the call
 *   returns; its events and `get` tell how it went.
 * - `get`: GET runs/{runId}.
 * - `events`: GET runs/{runId}/events. Every event after `afterSeq` (0 for all), stored
 *   ones first, then live ones as they happen, ending after `ended`. The iteration stops
 *   early when `signal` aborts (the client went away); that never stops the run.
 * - `answer`: POST runs/{runId}/answers.
 * - `stop`: POST runs/{runId}/stop. The run ends `stopped` with what it has; a person's Stop
 *   leaves a resume handle, so the run can be carried on.
 * - `control`: POST runs/{runId}/control. `take_over` holds the run at its next step for the
 *   person; `hand_back` lets it go on (`./run-control/`).
 * - `list`: GET runs, newest first; a person sees only their own.
 * - `evidence`: GET runs/{runId}/evidence. What the run did, read from what Core keeps for its attempt: its events and
 *   result, the attempt's record, the runtime session it ran under and the datasets it stored, with their rows
 *   (`./evidence/`). Another person's run is `unknown_run`, as with `get`.
 * - `exportFlow`: POST fluxnodes/{name}/export, pinning when asked (plan, N8).
 * - `exportFlowById`: POST flows/export. An existing Flow of a home project exported by its id, whether or not it is any
 *   FluxNode's yet, as the same document; its FluxNode is resolved as a run of `flow` resolves it, registering nothing
 *   (`./by-flow/`).
 * - `importFlow`: POST flows/import. An export taken into a project under a FluxNode name, so its next run replays
 *   it (`./flow-import/`).
 * - `startRecording`: POST recordings/start. Starts a recording on an authorized connected client (`./recordings/`).
 * - `stopRecording`: POST recordings/stop. Stops an active recording on an authorized connected client (`./recordings/`).
 * - `describeRecording`: POST recordings/{recordingId}/describe. Renames, annotates or archives a recording (`./recordings/`).
 * - `listRecordings`: GET recordings. Lists recordings in projects the caller may use, newest first (`./recordings/`).
 * - `deleteRecordings`: POST recordings/delete. Deletes recordings in projects the caller may use (`./recordings/`).
 */
export type FluxNodeService = {
  /** In-process lifecycle only: refuse new work, stop admitted runs and await their finalization. Not an HTTP endpoint. */
  close?(): Promise<void>;
  /**
   * In-process only, not an HTTP endpoint: the FluxNodes project, found or made, where a run with no home lives. A local
   * engine keeps a client's own recording there when the client names no project, so a run with no home may name it as
   * evidence (`runtime/recording/client-gateway/owner-project-context.ts`, `./run-context/admission.ts`).
   */
  recordingHome?(): Promise<string>;
  register(caller: FluxNodeCaller, request: FluxNodeRegisterSpecRequest): Promise<FluxNodeServiceOutcome<FluxNodeRegisterSpecResponse>>;
  start(caller: FluxNodeCaller, request: FluxNodeRunRequest): Promise<FluxNodeServiceOutcome<FluxNodeRunStateBody>>;
  get(caller: FluxNodeCaller, runId: string): Promise<FluxNodeServiceOutcome<FluxNodeRunStateBody>>;
  events(caller: FluxNodeCaller, runId: string, afterSeq: number, signal: AbortSignal): Promise<FluxNodeServiceOutcome<AsyncIterable<FluxNodeRunEvent>>>;
  answer(caller: FluxNodeCaller, runId: string, answer: FluxNodeEventAnswer): Promise<FluxNodeServiceOutcome<FluxNodeAnswerEventResponse>>;
  stop(caller: FluxNodeCaller, runId: string, request: FluxNodeStopRunRequest): Promise<FluxNodeServiceOutcome<FluxNodeRunStateBody>>;
  control(caller: FluxNodeCaller, runId: string, request: FluxNodeRunControl): Promise<FluxNodeServiceOutcome<FluxNodeRunStateBody>>;
  list(caller: FluxNodeCaller, query: FluxNodeListRunsQuery): Promise<FluxNodeServiceOutcome<FluxNodeListRunsResponse>>;
  evidence(caller: FluxNodeCaller, runId: string): Promise<FluxNodeServiceOutcome<FluxNodeRunEvidence>>;
  exportFlow(caller: FluxNodeCaller, name: string, request: FluxNodeExportFlowRequest): Promise<FluxNodeServiceOutcome<FluxNodeFlowExport>>;
  exportFlowById(caller: FluxNodeCaller, request: FluxNodeExportFlowByIdRequest): Promise<FluxNodeServiceOutcome<FluxNodeFlowExport>>;
  importFlow(caller: FluxNodeCaller, request: FluxNodeImportFlowRequest): Promise<FluxNodeServiceOutcome<FluxNodeImportFlowResponse>>;
  startRecording(caller: FluxNodeCaller, request: FluxNodeStartRecordingRequest): Promise<FluxNodeServiceOutcome<FluxNodeRecording>>;
  stopRecording(caller: FluxNodeCaller, request: FluxNodeStopRecordingRequest): Promise<FluxNodeServiceOutcome<FluxNodeRecording>>;
  describeRecording(caller: FluxNodeCaller, recordingId: string, request: FluxNodeDescribeRecordingRequest): Promise<FluxNodeServiceOutcome<FluxNodeRecording>>;
  listRecordings(caller: FluxNodeCaller, query: FluxNodeListRecordingsQuery): Promise<FluxNodeServiceOutcome<FluxNodeListRecordingsResponse>>;
  deleteRecordings(caller: FluxNodeCaller, request: FluxNodeDeleteRecordingsRequest): Promise<FluxNodeServiceOutcome<FluxNodeDeleteRecordingsResponse>>;
};
