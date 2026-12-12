// The client: `FluxIQ.connect()` reaches a FluxIQ server (the local engine, the hosted
// service, a self-hosted or a cloud server, all the same way), then `run` and `stream`
// drive FluxNodes over the FluxNode HTTP API. Everything the engine decides stays in the
// engine; this is a thin client (plan, N9). This class is browser-safe; the Node entry
// subclasses it to add the credential chain and signing keys.

import type { FluxIQClientSettings } from "@fluxiq/contracts/connection";
import {
  FLUXNODE_API_PATHS,
  fluxNodeAnswerEventResponseSchema,
  fluxNodeApiPath,
  fluxNodeDeleteRecordingsResponseSchema,
  fluxNodeDescribeRecordingResponseSchema,
  fluxNodeFlowExportSchema,
  fluxNodeImportFlowResponseSchema,
  fluxNodeListRecordingsResponseSchema,
  fluxNodeListRunsResponseSchema,
  fluxNodeRegisterSpecResponseSchema,
  fluxNodeRunEvidenceSchema,
  fluxNodeRunStateSchema,
  fluxNodeStartRecordingResponseSchema,
  fluxNodeStartRunResponseSchema,
  fluxNodeStopRecordingResponseSchema,
  fluxNodeStopRunResponseSchema,
  parseFluxNodeEventAnswer,
  parseFluxNodeRunControl,
  type FluxNodeDeleteRecordingsRequest,
  type FluxNodeDeleteRecordingsResponse,
  type FluxNodeDescribeRecordingRequest,
  type FluxNodeEventAnswer,
  type FluxNodeFlowExport,
  type FluxNodeImportFlowResponse,
  type FluxNodeListRecordingsResponse,
  type FluxNodeListRunsQuery,
  type FluxNodeListRunsResponse,
  type FluxNodeRecording,
  type FluxNodeRegisterSpecResponse,
  type FluxNodeRunControl,
  type FluxNodeRunEvent,
  type FluxNodeRunEvidence,
  type FluxNodeRunRequestInput,
  type FluxNodeRunStateBody,
  type FluxNodeStartRecordingRequest,
  type FluxNodeStopRecordingRequest
} from "@fluxiq/contracts/fluxnode";
import type {
  DeleteRecordingsOptions,
  DescribeRecordingOptions,
  ListRecordingsOptions,
  StartRecordingOptions,
  StopRecordingOptions
} from "./recording-types.ts";
import type { JsonObject } from "@fluxiq/contracts/core";
import { z } from "zod";
import { linkToServer, type FluxIQConnectOptions, type ServerLink } from "../connection/index.ts";
import type { AnyFluxNode, FluxNode, InputOf, OutputOf } from "../define/index.ts";
import { SdkError } from "../errors/index.ts";
import type { TypeSchemaInput } from "../schema/index.ts";
import type { BuiltPipeline } from "../pipeline/index.ts";
import { buildPipelineRunRequest } from "./build-pipeline-run-request.ts";
import { buildResumeRequest, buildRunRequest } from "./build-run-request.ts";
import type { ResumeOptions } from "./resume-options.ts";
import { executeRun } from "./execute-run.ts";
import { finishPipelineRun } from "./finish-pipeline-run.ts";
import { finishRun } from "./finish-run.ts";
import { answeringEvents } from "./answering-events.ts";
import { followAnswer } from "./follow-answer.ts";
import { followRun } from "./follow-run.ts";
import { pipelineRunOptions } from "./pipeline-run-options.ts";
import type { PipelineOutcome } from "./pipeline-run-types.ts";
import { startRunBody } from "./start-run-body.ts";
import type { FollowOptions, RunOptions, RunOutcome } from "./run-types.ts";
import { createTransport, type Transport, type TransportOptions } from "./transport.ts";

type Schemas = TypeSchemaInput | undefined;

/** The control answer's body is the server's to shape; the call succeeds on any 2xx. */
const CONTROL_ANSWER = z.unknown();

async function endedResult(events: AsyncGenerator<FluxNodeRunEvent>): Promise<Extract<FluxNodeRunEvent, { type: "ended" }>["result"]> {
  for await (const event of events) {
    if (event.type === "ended") return event.result;
  }
  throw new SdkError("protocol", "The run's events ended without its ended event.");
}

function refusedBody(what: string, issues: Array<{ path: string; message: string }>): string {
  return `The ${what} is not valid: ${issues.map((issue) => `${issue.path === "" ? "(body)" : issue.path}: ${issue.message}`).join("; ")}`;
}

/** A connection to a FluxIQ server: the local engine, the hosted service, a self-hosted or a cloud server. Make one with `FluxIQ.connect()`. */
export class FluxIQ {
  /** The server's origin. */
  readonly url: string;
  readonly #transport: Transport;
  readonly #settings: FluxIQClientSettings | undefined;

  protected constructor(link: ServerLink) {
    this.url = link.url;
    const transport: TransportOptions = { baseUrl: link.url, session: link.session, fetch: link.fetch };
    if (link.credentials !== undefined) transport.credentials = link.credentials;
    this.#transport = createTransport(transport);
    this.#settings = link.settings;
  }

  /**
   * Connects to the server `options` describe (`FluxIQServerConnection`): no `url` is the local engine; `credential`
   * is an `api-key`, a `paired-client` token or the `panel-session` cookie, and none is open mode. This entry reads
   * no environment or file and makes no request, so a refused token fails on the first call. `settings` go with
   * every run as `context.clientSettings`.
   */
  static async connect(options: FluxIQConnectOptions = {}): Promise<FluxIQ> {
    return new FluxIQ(linkToServer(options));
  }

  /**
   * Runs `node` over `inputs` and returns how it ended. An achieved run's `outputs`
   * are typed by the node's zod outputs. Budget out, a stop and a wait for a person are
   * endings, not errors: narrow on `status`, and use `resumeHandle` with `resume`.
   */
  async run<I extends Schemas, O extends Schemas>(node: FluxNode<I, O>, inputs: InputOf<I>, options: RunOptions = {}): Promise<RunOutcome<OutputOf<O>>> {
    const result = await endedResult(this.stream(node, inputs, options));
    return finishRun<OutputOf<O>>(node as unknown as AnyFluxNode, result);
  }

  /**
   * Continues a run that ended `budget_out`, `stopped` or `waiting_for_person`, from its `resumeHandle`; `addBudgetUsd` raises its budget.
   * After the engine restarted, a run with secret inputs goes on once they are given again, as `secretInputs`.
   */
  async resume<I extends Schemas, O extends Schemas>(node: FluxNode<I, O>, resumeHandle: string, options: ResumeOptions = {}): Promise<RunOutcome<OutputOf<O>>> {
    const events = executeRun(this.#transport, buildResumeRequest(resumeHandle, options), node as unknown as AnyFluxNode, options, this.#settings);
    return finishRun<OutputOf<O>>(node as unknown as AnyFluxNode, await endedResult(events));
  }

  /**
   * Runs `node` and yields every event: steps, cost, and the ones that wait for this
   * process, which are answered before they are yielded (the check, `onPersonNeeded`,
   * transforms). The last event is `ended`.
   */
  stream<I extends Schemas, O extends Schemas>(node: FluxNode<I, O>, inputs: InputOf<I>, options: RunOptions = {}): AsyncGenerator<FluxNodeRunEvent> {
    const any = node as unknown as AnyFluxNode;
    return executeRun(this.#transport, buildRunRequest(any, inputs, options), any, options, this.#settings);
  }

  /** Runs `node` once per sample, one after another, as `fluxiq learn` does before deployment. */
  async learn<I extends Schemas, O extends Schemas>(node: FluxNode<I, O>, samples: Array<InputOf<I>>, options: RunOptions = {}): Promise<Array<RunOutcome<OutputOf<O>>>> {
    const outcomes: Array<RunOutcome<OutputOf<O>>> = [];
    for (const sample of samples) outcomes.push(await this.run(node, sample, options));
    return outcomes;
  }

  /** Registers `node`'s spec without running it. Idempotent. */
  register(node: AnyFluxNode): Promise<FluxNodeRegisterSpecResponse> {
    return this.#transport.json({ method: "POST", path: FLUXNODE_API_PATHS.specs, body: { spec: node.spec }, answer: fluxNodeRegisterSpecResponseSchema });
  }

  /** Registers a pipeline built by `pipeline(...).build()` without running it. Idempotent; the answer's `specHash` is the pipeline's hash. */
  registerPipeline(built: BuiltPipeline): Promise<FluxNodeRegisterSpecResponse> {
    return this.#transport.json({ method: "POST", path: FLUXNODE_API_PATHS.specs, body: { pipeline: built.definition }, answer: fluxNodeRegisterSpecResponseSchema });
  }

  /**
   * Runs a pipeline built by `pipeline(...).build()` over `inputs` and returns how it ended. The engine compiles
   * it into a Flow and registers it on the way. Its function transforms and sinks are served from the built
   * callbacks over `transform_needed` (`options.transforms` adds to or replaces them). An achieved run's `outputs`
   * are the final records, typed `R` by the program and checked against the pipeline's declared output type.
   * Budget out, a stop and a wait for a person are endings, not errors; narrow on `status`.
   */
  async runPipeline<R = JsonObject>(built: BuiltPipeline, inputs: JsonObject = {}, options: RunOptions = {}): Promise<PipelineOutcome<R>> {
    const result = await endedResult(this.streamPipeline(built, inputs, options));
    return finishPipelineRun<R>(built, result);
  }

  /** Continues a pipeline run that ended `budget_out` or `waiting_for_person`, from its `resumeHandle`. */
  async resumePipeline<R = JsonObject>(built: BuiltPipeline, resumeHandle: string, options: ResumeOptions = {}): Promise<PipelineOutcome<R>> {
    const events = executeRun(this.#transport, buildResumeRequest(resumeHandle, options), undefined, pipelineRunOptions(built, options), this.#settings);
    return finishPipelineRun<R>(built, await endedResult(events));
  }

  /** Runs a pipeline and yields every event; the program's callbacks are answered before the event is yielded. The last event is `ended`. */
  streamPipeline(built: BuiltPipeline, inputs: JsonObject = {}, options: RunOptions = {}): AsyncGenerator<FluxNodeRunEvent> {
    return executeRun(this.#transport, buildPipelineRunRequest(built, inputs, options), undefined, pipelineRunOptions(built, options), this.#settings);
  }

  /**
   * Starts a run and answers at once with its state, usually `running`, without following it or answering its
   * events: for a client that shows a run (`follow`, `answer`, `stop`, `control`, `getRun`) rather than drives it.
   * Carry on a run with `{ resumeHandle, addBudgetUsd }`. The connection's settings go as `context.clientSettings`.
   */
  startRun(request: FluxNodeRunRequestInput): Promise<FluxNodeRunStateBody> {
    return this.#transport.json({ method: "POST", path: FLUXNODE_API_PATHS.runs, body: startRunBody(request, this.#settings), answer: fluxNodeStartRunResponseSchema });
  }

  /**
   * Runs an existing Flow of the project `home` as its FluxNode and answers at once with the run's state, as
   * `startRun` does: the server resolves which FluxNode the Flow is, the same way for every client, registering one from
   * the Flow's goal when it says none. `start` is where to begin when the Flow's task keeps no start of its own; the rest
   * is the run request's (`inputs`, `options`, `context` beside its `home`, `idempotencyKey`, ...).
   */
  startFlowRun(flowId: string, home: string, request: Omit<FluxNodeRunRequestInput, "spec" | "name" | "specHash" | "resumeHandle" | "pipeline" | "flow" | "addBudgetUsd" | "secretInputs"> & { start?: string } = {}): Promise<FluxNodeRunStateBody> {
    const { start, context, ...rest } = request;
    return this.startRun({ ...rest, flow: { flowId, ...(start === undefined ? {} : { start }) }, context: { ...context, home: { projectId: home } } });
  }

  /** Answers an event that waits for one: a person's `done` or `declined`, a check, or a transform's records. */
  async answer(runId: string, answer: FluxNodeEventAnswer): Promise<void> {
    const checked = parseFluxNodeEventAnswer(answer);
    if (!checked.ok) throw new SdkError("invalid_inputs", refusedBody("answer", checked.issues), { issues: checked.issues });
    await this.#transport.json({ method: "POST", path: fluxNodeApiPath("runAnswers", { runId }), body: checked.value, answer: fluxNodeAnswerEventResponseSchema });
  }

  /** A person takes the run over (`take_over`), or hands it back (`hand_back`). */
  async control(runId: string, action: FluxNodeRunControl["action"]): Promise<void> {
    const checked = parseFluxNodeRunControl({ action });
    if (!checked.ok) throw new SdkError("invalid_inputs", refusedBody("control", checked.issues), { issues: checked.issues });
    await this.#transport.json({ method: "POST", path: fluxNodeApiPath("runControl", { runId }), body: checked.value, answer: CONTROL_ANSWER });
  }

  /** A run's state, with its result once it has ended. */
  getRun(runId: string): Promise<FluxNodeRunStateBody> {
    return this.#transport.json({ method: "GET", path: fluxNodeApiPath("run", { runId }), answer: fluxNodeRunStateSchema });
  }

  /**
   * What a run did, read from what the server keeps for it: its events and result, and for its attempt the trail of
   * calls and steps with their outcomes, the steps it wrote, its runtime session (run detail, action records, runtime
   * events, recovery) and every dataset it stored, with all of its rows. Parts the server could not read are in `gaps`.
   */
  getRunEvidence(runId: string): Promise<FluxNodeRunEvidence> {
    return this.#transport.json({ method: "GET", path: fluxNodeApiPath("runEvidence", { runId }), answer: fluxNodeRunEvidenceSchema });
  }

  /** A page of runs, newest first. */
  listRuns(query: Partial<FluxNodeListRunsQuery> = {}): Promise<FluxNodeListRunsResponse> {
    return this.#transport.json({ method: "GET", path: withQueryParams(FLUXNODE_API_PATHS.runs, query), answer: fluxNodeListRunsResponseSchema });
  }

  /** Stops a run; it ends `stopped` with what it has. */
  stop(runId: string, reason?: string): Promise<FluxNodeRunStateBody> {
    return this.#transport.json({ method: "POST", path: fluxNodeApiPath("runStop", { runId }), body: reason === undefined ? {} : { reason }, answer: fluxNodeStopRunResponseSchema });
  }

  /**
   * A FluxNode's learned Flow as a reviewable document; with `pin`, the engine replays exactly that Flow from now on.
   * A pinned FluxNode's runs hold their changes as proposals (`export.proposals`); pinning adopts the one `proposal` names, else the newest waiting.
   */
  exportFlow(name: string, options?: { specHash?: string; pin?: boolean; proposal?: string; home?: string }): Promise<FluxNodeFlowExport>;
  /**
   * An existing Flow of project `home` exported by its id, whether or not it is any FluxNode's yet: the same document,
   * which `importFlow` takes. Its FluxNode is the one a `startFlowRun` of it would run, resolved without registering
   * anything; `start` is where to begin for a Flow whose task keeps none.
   */
  exportFlow(flow: { flowId: string; home: string; start?: string }): Promise<FluxNodeFlowExport>;
  exportFlow(target: string | { flowId: string; home: string; start?: string }, options: { specHash?: string; pin?: boolean; proposal?: string; home?: string } = {}): Promise<FluxNodeFlowExport> {
    if (typeof target !== "string") {
      const byId: { flowId: string; home: { projectId: string }; start?: string } = { flowId: target.flowId, home: { projectId: target.home } };
      if (target.start !== undefined) byId.start = target.start;
      return this.#transport.json({ method: "POST", path: FLUXNODE_API_PATHS.flowExport, body: byId, answer: fluxNodeFlowExportSchema });
    }
    const name = target;
    const body: { specHash?: string; pin: boolean; proposal?: string; home?: { projectId: string } } = { pin: options.pin ?? false };
    if (options.specHash !== undefined) body.specHash = options.specHash;
    if (options.proposal !== undefined) body.proposal = options.proposal;
    if (options.home !== undefined) body.home = { projectId: options.home };
    return this.#transport.json({ method: "POST", path: fluxNodeApiPath("fluxNodeExport", { name }), body, answer: fluxNodeFlowExportSchema });
  }

  /**
   * Takes a Flow `exportFlow` gave (here or on another server) into a project under a FluxNode name, so that FluxNode's
   * next run replays it: `name` defaults to the export's, `home` to the owner project. A name already registered there
   * with another spec is refused unless `replace` is true.
   */
  importFlow(flow: FluxNodeFlowExport, options: { name?: string; home?: string; replace?: boolean } = {}): Promise<FluxNodeImportFlowResponse> {
    const body: { flow: FluxNodeFlowExport; name?: string; home?: { projectId: string }; replace: boolean } = { flow, replace: options.replace ?? false };
    if (options.name !== undefined) body.name = options.name;
    if (options.home !== undefined) body.home = { projectId: options.home };
    return this.#transport.json({ method: "POST", path: FLUXNODE_API_PATHS.flowImport, body, answer: fluxNodeImportFlowResponseSchema });
  }

  /** Starts a remote recording on an authorized connected client (`POST /recordings/start`). */
  startRecording(options: StartRecordingOptions): Promise<FluxNodeRecording> {
    const body: FluxNodeStartRecordingRequest = {
      description: options.description,
      ...optionalHome(options.home),
      ...(options.clientId === undefined ? {} : { clientId: options.clientId }),
      ...(options.sessionId === undefined ? {} : { sessionId: options.sessionId }),
      ...(options.domainId === undefined ? {} : { domainId: options.domainId })
    };
    return this.#transport.json({ method: "POST", path: FLUXNODE_API_PATHS.recordingsStart, body, answer: fluxNodeStartRecordingResponseSchema });
  }

  /** Stops an active remote recording (`POST /recordings/stop`). */
  stopRecording(options: StopRecordingOptions = {}): Promise<FluxNodeRecording> {
    const body: FluxNodeStopRecordingRequest = {
      ...(options.sessionId === undefined ? {} : { sessionId: options.sessionId }),
      ...(options.clientId === undefined ? {} : { clientId: options.clientId }),
      ...(options.recordingId === undefined ? {} : { recordingId: options.recordingId }),
      ...optionalHome(options.home)
    };
    return this.#transport.json({ method: "POST", path: FLUXNODE_API_PATHS.recordingsStop, body, answer: fluxNodeStopRecordingResponseSchema });
  }

  /** Updates a recording's name, description or archive state (`POST /recordings/{recordingId}/describe`). */
  describeRecording(recordingId: string, options: DescribeRecordingOptions = {}): Promise<FluxNodeRecording> {
    const body: FluxNodeDescribeRecordingRequest = {
      ...(options.description === undefined ? {} : { description: options.description }),
      ...(options.name === undefined ? {} : { name: options.name }),
      ...(options.archived === undefined ? {} : { archived: options.archived }),
      ...optionalHome(options.home)
    };
    return this.#transport.json({ method: "POST", path: fluxNodeApiPath("recordingDescribe", { recordingId }), body, answer: fluxNodeDescribeRecordingResponseSchema });
  }

  /** Lists recordings in authorized projects, newest first (`GET /recordings`). */
  listRecordings(options: ListRecordingsOptions = {}): Promise<FluxNodeListRecordingsResponse> {
    return this.#transport.json({ method: "GET", path: withQueryParams(FLUXNODE_API_PATHS.recordings, options), answer: fluxNodeListRecordingsResponseSchema });
  }

  /** Deletes recordings in authorized projects (`POST /recordings/delete`). */
  deleteRecordings(options: DeleteRecordingsOptions): Promise<FluxNodeDeleteRecordingsResponse> {
    const body: FluxNodeDeleteRecordingsRequest = {
      recordingIds: options.recordingIds,
      ...optionalHome(options.home)
    };
    return this.#transport.json({ method: "POST", path: FLUXNODE_API_PATHS.recordingsDelete, body, answer: fluxNodeDeleteRecordingsResponseSchema });
  }

  /**
   * Follows a run's events (server-sent events) from its first event, or after `after`, until `ended` or `signal` aborts,
   * which stops following and never the run, and ends an answer this process was working out or sending. Given handlers (`FollowOptions`: a `node` whose check answers `check_needed`,
   * `onPersonNeeded`, `transforms`), it answers the events it has a handler for before yielding them, as `run` does, so a
   * run started with `startRun` (or elsewhere) is followed and answered in one loop; an event it has no handler for waits
   * for whoever can answer it. `follow(runId, after, signal)` still reads without answering.
   */
  follow(runId: string, after: number | FollowOptions = 0, signal?: AbortSignal): AsyncGenerator<FluxNodeRunEvent> {
    const options: FollowOptions = typeof after === "number" ? { after, ...(signal === undefined ? {} : { signal }) } : after;
    const events = followRun(this.#transport, fluxNodeApiPath("runEvents", { runId }), { after: options.after ?? 0, onUnreachable: options.onUnreachable, ...(options.signal === undefined ? {} : { signal: options.signal }) });
    return answeringEvents(this.#transport, runId, events, { answer: followAnswer(options), onEvent: options.onEvent, signal: options.signal });
  }
}

function optionalHome(home: string | undefined): { home?: { projectId: string } } {
  return home === undefined ? {} : { home: { projectId: home } };
}

function withQueryParams(basePath: string, query: Record<string, string | number | boolean | undefined>): string {
  const parameters = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) if (value !== undefined) parameters.set(key, String(value));
  const text = parameters.toString();
  return text === "" ? basePath : `${basePath}?${text}`;
}

