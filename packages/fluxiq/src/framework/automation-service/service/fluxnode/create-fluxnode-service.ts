// The FluxNode runner behind the FluxNode HTTP API (`./fluxnode-service.ts`; fluxnode-plan N9): what a
// headless server builds from a FluxIQ instance,
//
//   createFluxNodeService({ service: fluxiq.programs.automationStudio, domainId: fluxiq.activeDomainId })
//
// Each endpoint checks what only Core can (a registered name, inputs against the registered spec, an
// event that waits, a run that has not ended, whose run it is) and answers a refusal in the contracts'
// codes. A run is started and returned at once as `running`; it goes on after the call
// (`./run-fluxnode.ts`), and its events and `get` tell how it went. Live runs are held in memory and
// every run's record is written to the run store (`./run-registry.ts`, `./run-store/`), so a restarted
// Core reads its runs back.
//
// **The one door** (t1114, "FluxNodes are the only way to use FluxIQ Core"): a person's run comes through
// here as a FluxNode run too, as that person (`./callers/`), with what the chat would have passed for it in
// the run's `context` (`./run-context/`), in a home project they may use when it names one (`./homes/`), in the
// environment its runtime selects (`./runtime-view/`), and with take over and hand back (`./run-control/`).
//
// **A pipeline is run here too** (`./pipeline/`): registered by name under its `dataPipelineHash` beside the
// FluxNodes, started by `pipeline` or by name, with the same events, stop and result. Its map steps run
// registered FluxNodes as runs of their own, through the same registry and run code as any run.
//
// **A run that throws** is Core failing, not the task: it ends `stopped` with what it had, after a
// failed step event naming only the error's kind. There is no `failed` ending to give it.
//
// **Closing it is Core closing, not a Stop** (`./run-registry.ts`): every attempt it runs stops where it stands and is kept,
// and every run waits for a person with its resume handle, so an engine stopped for an upgrade loses no run. A person's
// Stop that came first stays a Stop.
//
// **A pin is enforced on every run** (`./pin/`): kept with the Flow, read as each run starts.
//
// **Each run's lasting acts are its own** (`./act-scope/`): scoped as it is launched by its idempotency key
// and request, or its own id; a resume keeps the first run's scope, and a pipeline's child runs are runs.
//
// **A resume carries the same attempt on** (`./carry-on/`): the run is launched inside the carry-on decision, so
// its attempt goes on with its id, its record and a purse of what was left plus what was added, never a new one.

import { createHash, randomUUID } from "node:crypto";
import { checkFluxNodeRunInputs, fillFluxNodeGoal, fluxNodeApiPath, resolveFluxNodeOptions, type FluxNodeIssue, type FluxNodeRunResult, type FluxNodeSpec } from "@fluxiq/contracts/fluxnode";
import type { ClientGatewayService } from "../../../../client-gateway/index.ts";
import type { JsonObject } from "../../../../core/index.ts";
import type { AutomationStudioLlmModelCaller } from "../../../../runtime/llm/index.ts";
import type { AutomationStudioClientGatewayBridge } from "../../../../runtime/recording/client-gateway/index.ts";
import type { AutomationStudioService } from "../../service.ts";
import { FluxNodeIdempotencyKeys, fluxNodeActScope, fluxNodeChildActScope, fluxNodeExecutionOwner, fluxNodeRequestIdentity, fluxNodeRunSecrets, fluxNodeSecretBindings, fluxNodeScopedMemoryProblem, fluxNodeExecutionTask, fluxNodeExecutionTargets } from "./act-scope/index.ts";
import { fluxNodeCallerOwnsRun, fluxNodeKeySlot, fluxNodeModelCaller, fluxNodeRunOwner, type FluxNodeRunOwner } from "./callers/index.ts";
import { FluxNodeCarryOns } from "./carry-on/index.ts";
import { fluxNodeCallerKey } from "./caller-key.ts";
import { fluxNodeExportOfFlow, fluxNodeProjectRuntime, type FluxNodeOfFlowSource } from "./by-flow/index.ts";
import { fluxNodeEventStream } from "./events/index.ts";
import { fluxNodeRunEvidence } from "./evidence/index.ts";
import { fluxNodeFlowExport } from "./flow-export.ts";
import { fluxNodeImportFlow } from "./flow-import/index.ts";
import { FluxNodeRun, type FluxNodeRunCarried } from "./fluxnode-run.ts";
import type { FluxNodeService, FluxNodeServiceOutcome, FluxNodeServiceRefusal } from "./fluxnode-service.ts";
import { FluxNodeHomes, fluxNodeHomeRefusal, type FluxNodeProjectAccess } from "./homes/index.ts";
import { FluxNodeOwnerFlows } from "./owner-flows.ts";
import { FluxNodePins } from "./pin/index.ts";
import { createPipelineDatasets, fluxNodePipelineResult, isRegisteredPipeline, pipelineInputIssues, runFluxNodePipeline, type FluxNodePipelineContext, type FluxNodeRegistered } from "./pipeline/index.ts";
import { fluxNodeDeleteRecordings, fluxNodeDescribeRecording, fluxNodeListRecordings, fluxNodeStartRecording, fluxNodeStopRecording, type FluxNodeRecordingsSource } from "./recordings/index.ts";
import { fluxNodeResultOf } from "./result-of.ts";
import { fluxNodeContextRefusal } from "./run-context/index.ts";
import { fluxNodeRecordRunControl, fluxNodeRunControl } from "./run-control/index.ts";
import { runFluxNode, type FluxNodeRunContext, type FluxNodeSymbolicRuntimePort, type SymbolicLlmCompleter } from "./run-fluxnode.ts";
import { FluxNodeRunRegistry } from "./run-registry.ts";
import { createMemoryFluxNodeRunStore, createProjectFluxNodeRunStore, type FluxNodeRunStore } from "./run-store/index.ts";
import { fluxNodeEnvironmentScopeProblem, fluxNodeRuntimeView, type FluxNodeEnvironmentScope, type FluxNodeRuntimes } from "./runtime-view/index.ts";
import { fluxNodeSpecRefusal } from "./spec-refusal.ts";
import { fluxNodeTargetOf } from "./target-of.ts";
import type { FluxNodeHostPool } from "./hosts/index.ts";
import { createMemoryPipelineState, type PipelineFetch, type PipelineFileWriter, type PipelineState } from "../pipelines/index.ts";
import { AutomationStudioTaskAttemptClosed } from "../answer-first/attempt-in-flight/index.ts";

/** What the runner is built from. Only `service` is needed; the rest default as a local engine wants. */
export type FluxNodeServiceSource = {
  service: AutomationStudioService;
  /** The domain the owner project is for: the instance's active one. */
  domainId?: string | null | undefined;
  /** The active domain's leased execution resources. Pipeline controllers acquire only through their leaf calls. */
  hosts?: Pick<FluxNodeHostPool, "domainId" | "run"> & { heldAllowanceMs?: number | undefined } | undefined;
  /**
   * How long this server keeps its place for a run a person holds, where `hosts` says nothing of its own: the run then
   * parks, resumable, and the place is free (t1131 H-3; `./hosts/held-allowance.ts`). Absent, it keeps holding: a server
   * on one person's own computer, whose browser is theirs and whose place nobody else waits for.
   */
  heldRunAllowanceMs?: number | undefined;
  /**
   * The process's runtime-bundle registry (t1114 I-2, I-4; `fluxiq.runtimeBundles`), never one made for this service.
   * A run's spec `runtime` selects its environment there; absent, every run is in the service's bound one.
   */
  runtimes?: FluxNodeRuntimes | undefined;
  /** Whether the selected environment lets a FluxNode's scope and start run there (t1113's checks, bound by the host). Absent, nothing is checked. */
  environmentScope?: FluxNodeEnvironmentScope | undefined;
  /**
   * Whether a person may use a project they name as a home (`./homes/project-access.ts`): the panel's own project access
   * decision, which the host that serves people binds. Absent, a host serves only its owner, and a named home need only exist.
   */
  projectAccess?: FluxNodeProjectAccess | undefined;
  /**
   * Where run records are kept (`./run-store/`). Defaults to the projects themselves when the service has storage,
   * so runs, their keys and resume handles outlive a restart; to memory when it has none.
   */
  runStore?: FluxNodeRunStore | undefined;
  /** Whose key pays for the owner's attempts' model calls. Defaults to the local owner. A person's run is paid by that person. */
  modelCaller?: AutomationStudioLlmModelCaller | undefined;
  /** Where an attempt starts. Defaults to the spec's `start`. */
  startLocationOf?: ((spec: FluxNodeSpec) => string | undefined) | undefined;
  /** How long a `person_needed` event waits before the run waits for a person instead. Defaults to 10 minutes. */
  personWaitMs?: number | undefined;
  /** How long `stop` waits for the run to end before answering with its state. Defaults to 30 seconds. */
  stopWaitMs?: number | undefined;
  now?: (() => number) | undefined;
  /** What pipelines remember between runs (incremental keys, cached calls). Defaults to memory, which a restart forgets. */
  pipelineState?: PipelineState | undefined;
  /** A pipeline webhook sink's POST. Defaults to the global `fetch`. */
  pipelineFetch?: PipelineFetch | undefined;
  /** A pipeline file sink's writer, confined to the host's directory (`createDirectoryFileWriter`). Defaults to none: file sinks cannot run. */
  pipelineWriteFile?: PipelineFileWriter | undefined;
  /** The workspace's client gateway, used to authorize and target connected client sessions for remote recording control. */
  clientGateway?: ClientGatewayService | undefined;
  /** The client-gateway recording bridge, used to start and stop recordings on connected clients. */
  clientGatewayBridge?: AutomationStudioClientGatewayBridge | undefined;
  /** Optional symbolic Connections Engine host; used when a FluxNode resolves `reasoner: "symbolic"`. */
  symbolic?: FluxNodeSymbolicRuntimePort | undefined;
  /** Optional structural LLM completer forwarded to symbolic hybrid adapters (`teacher` and `goal_compiler`). */
  llmCompleter?: SymbolicLlmCompleter | undefined;
};

/** Who a run is for, beside what it runs: whose it is, whose key pays, and its home project. */
type Made = { owner: FluxNodeRunOwner; payer?: AutomationStudioLlmModelCaller | undefined; home?: string | undefined; /** The attempt a resumed run carries on, and what lets go of it once the run's work is over (`./carry-on/`). */ carriesOn?: { attemptId: string; letGo: () => Promise<void> } | undefined };

const OWNER: AutomationStudioLlmModelCaller = { actorUserId: "fluxnode.owner", actorSessionId: "fluxnode.open-mode" };
const PERSON_WAIT_MS = 10 * 60 * 1000;
const STOP_WAIT_MS = 30_000;
const NO_RUN: FluxNodeServiceRefusal = { code: "unknown_run", message: "No run has that id." };
const KEY_CONFLICT: FluxNodeServiceRefusal = { code: "idempotency_conflict", message: "That idempotency key was used with a different request." };
const CLOSING: FluxNodeServiceRefusal = { code: "invalid_request", message: "The FluxNode service is closing." };

const ok = <T>(value: T): FluxNodeServiceOutcome<T> => ({ ok: true, value });
const refuse = <T>(refusal: FluxNodeServiceRefusal): FluxNodeServiceOutcome<T> => ({ ok: false, refusal });

export function createFluxNodeService(source: FluxNodeServiceSource): FluxNodeService {
  if (source.hosts && source.domainId !== source.hosts.domainId) throw new Error("managed_host.domain_mismatch: The pool must serve the instance's explicitly bound domain.");
  const now = source.now ?? Date.now;
  const flows = new FluxNodeOwnerFlows(source.service, source.domainId, now);
  const homes = new FluxNodeHomes(flows, source.service, source.domainId, now);
  // What a named home project is checked against: a person's must be one they may use (`./homes/home-refusal.ts`).
  const homeAccess = { service: source.service, projectAccess: source.projectAccess, ownerProject: () => flows.existingProjectId() };
  const store = source.runStore ?? (source.service.projectPaths.root ? createProjectFluxNodeRunStore(source.service, { find: () => flows.existingProjectId(), make: () => flows.ownerProjectId() }) : createMemoryFluxNodeRunStore());
  const runs = new FluxNodeRunRegistry(store, now);
  const keys = new FluxNodeIdempotencyKeys(source.service);
  const activeScopes = new Map<string, FluxNodeRun>();
  const carryOns = new FluxNodeCarryOns();
  const pins = new FluxNodePins(source.service, flows, now);
  const startLocationOf = source.startLocationOf ?? ((spec: FluxNodeSpec) => spec.start);
  // A run that names a Flow (`flow`) runs that Flow's FluxNode, resolved one way for every client (`./by-flow/`).
  const ofFlow: FluxNodeOfFlowSource = { service: source.service, homes, pins, runtimeOf: fluxNodeProjectRuntime(source) };
  const runtimeOf = (spec: FluxNodeSpec) => {
    const selected = fluxNodeRuntimeView(source.runtimes, spec.runtime);
    if ("unserved" in selected) throw new Error(`fluxnode.runtime_unserved: ${selected.unserved}`);
    return selected.view;
  };
  const closing = new AbortController();
  const context: FluxNodeRunContext = {
    service: source.service, flows: homes, pins, hosts: source.hosts, modelCaller: source.modelCaller ?? OWNER, now, startLocationOf, closing: closing.signal,
    heldAllowanceMs: source.hosts?.heldAllowanceMs ?? source.heldRunAllowanceMs,
    personWaitMs: source.personWaitMs ?? PERSON_WAIT_MS, judgedWith: (flowId) => runs.judgedWith(flowId), runtimeOf,
    ...(source.symbolic !== undefined ? { symbolic: source.symbolic } : {}),
    ...(source.llmCompleter !== undefined ? { llmCompleter: source.llmCompleter } : {})
  };
  /** The stored runs read back before anything is asked of them; a store that cannot be read refuses the call. */
  const ready = async (): Promise<FluxNodeServiceRefusal | undefined> => {
    try {
      await runs.ready();
    } catch {
      return { code: "internal", message: "Core could not read the runs it keeps." };
    }
    return undefined;
  };
  /** Why the FluxNode's runtime cannot run here, or nothing (`./runtime-view/`). A pipeline names none. */
  const unserved = (registered: FluxNodeRegistered): string | undefined => {
    if (isRegisteredPipeline(registered)) return undefined;
    const selected = fluxNodeRuntimeView(source.runtimes, registered.spec.runtime);
    return "unserved" in selected ? selected.unserved : fluxNodeEnvironmentScopeProblem(source.environmentScope, selected.selected, registered.spec);
  };

  /** Where a pipeline run's datasets are kept: beside its record, in its project, for as long as Core keeps the run. */
  const datasetFile = (runId: string, name: string): string | undefined => {
    const projectId = runs.get(runId)?.run.target.projectId;
    return projectId === undefined ? undefined : source.service.projectPaths.projectFile(projectId, "fluxnode", "runs", `${runId}.${name}.json`);
  };
  /** A run reads what another stored where its own caller may see that run, and the two are in one project. */
  const datasetReadable = (readerRunId: string, runId: string): boolean => {
    const reader = runs.get(readerRunId)?.run;
    const stored = runs.get(runId)?.run;
    return reader !== undefined && stored !== undefined && stored.target.projectId === reader.target.projectId && fluxNodeCallerOwnsRun(reader.owner, stored.owner);
  };
  const pipelines: FluxNodePipelineContext = {
    service: source.service, flows, datasets: createPipelineDatasets({ readable: datasetReadable, ...(source.service.projectPaths.root ? { fileOf: datasetFile } : {}) }), state: source.pipelineState ?? createMemoryPipelineState(), now,
    fetch: source.pipelineFetch ?? postWithGlobalFetch, writeFile: source.pipelineWriteFile,
    runChild: async (registered, inputs, parent, invocation) => {
      if (!runs.accepting) return { refusal: "The FluxNode service is closing." };
      const actScope = invocation && parent.carried.actScope ? fluxNodeChildActScope(parent.carried.actScope, invocation, registered) : undefined;
      const carried: FluxNodeRunCarried = { inputs, ...(actScope === undefined ? {} : { actScope }), ...(parent.carried.options === undefined ? {} : { options: parent.carried.options }), correlationId: parent.carried.correlationId ?? parent.runId };
      const issues = inputIssuesOf(registered, inputs);
      if (issues.length) return { refusal: `The inputs of a call to "${registered.name}" do not fit it: ${issues[0]?.path ?? ""} ${issues[0]?.message ?? ""}`.trim() };
      const unservedHere = unserved(registered);
      if (unservedHere) return { refusal: unservedHere };
      // A child run is its parent's caller's: theirs to see, and paid by whoever pays for the parent.
      const run = await launch(registered, carried, undefined, parent.carried.targets, { owner: parent.owner, payer: parent.payer });
      if (!run) return { refusal: runs.accepting ? "Another live or unverified engine owns this child execution." : "The FluxNode service is closing." };
      if ("unreadable" in run) return { refusal: run.unreadable.message };
      return { run, ended: runs.get(run.runId)!.finished };
    }
  };

  const launch = async (registered: FluxNodeRegistered, carried: FluxNodeRunCarried, key: { key: string; request: unknown; scope: string } | undefined, admittedTargets: Readonly<Record<string, string>> | undefined, made: Made): Promise<FluxNodeRun | { unreadable: Error } | undefined> => {
    if (!runs.accepting) return undefined;
    return await runs.track(async () => {
    const runId = `fnr-${randomUUID()}`;
    // Whose lasting acts this run's are (`./act-scope/`): a resume's first run's, a key's first run's, else its own.
    const scoped: FluxNodeRunCarried = { ...carried, inputs: structuredClone(carried.inputs), actScope: carried.actScope ?? fluxNodeActScope({ runId, keyScope: key?.scope }) };
    const scope = JSON.stringify([registered.projectId, scoped.actScope]);
    return await keys.execution(scope, async () => {
      const held = activeScopes.get(scope);
      if (held && !held.result) return held;
      const owner = source.service.projectPaths.root ? await fluxNodeExecutionOwner(source.service.projectPaths.projectFile(registered.projectId, "fluxnode", "executions", `${createHash("sha256").update(scoped.actScope!).digest("hex")}.owner`)) : { release: async () => undefined };
      if (!owner) return undefined;
      let run: FluxNodeRun | undefined;
      const cleanup = async (): Promise<void> => {
        try { await owner.release(); }
        finally { if (run && activeScopes.get(scope) === run) activeScopes.delete(scope); }
      };
      let unreadable: Error | undefined;
      try {
        unreadable = await fluxNodeScopedMemoryProblem({ service: source.service, registered, scope: scoped.actScope!, taskKey: scoped.taskKey });
        if (unreadable) throw unreadable;
        const targets = await fluxNodeExecutionTargets(registered, flows, admittedTargets);
        if ("problem" in targets) {
          unreadable = targets.problem;
          throw unreadable;
        }
        const binding = await fluxNodeExecutionTask({
          file: source.service.projectPaths.root ? source.service.projectPaths.projectFile(registered.projectId, "fluxnode", "executions", `${createHash("sha256").update(scoped.actScope!).digest("hex")}.json`) : undefined,
          owner: source.service, identity: { projectId: registered.projectId, name: registered.name, specHash: registered.specHash, scope: scoped.actScope!, targets: targets.targets },
          choose: async () => {
            if (scoped.taskKey !== undefined) return scoped.taskKey;
            if (isRegisteredPipeline(registered)) return fluxNodeCallerKey(registered);
            // A words-keyed run's binding keeps a marker; its attempt names the task by its words (`./caller-key.ts`).
            if (scoped.context?.taskIdentity === "words") return fluxNodeCallerKey({ ...registered, words: true });
            const options = resolveFluxNodeOptions(registered.spec.options, scoped.options);
            return fluxNodeCallerKey({ ...registered, ...(options.mode === "explore" ? { explore: scoped.actScope } : { pinned: Boolean((await pins.view(registered)).record) }) });
          }
        });
        if ("problem" in binding) {
          unreadable = binding.problem;
          throw unreadable;
        }
        scoped.taskKey = binding.taskKey;
        scoped.targets = binding.targets;
        // Withheld from everything the run tells and from its record, from the first one written (`./secrets/`).
        const { texts, inputNames } = await fluxNodeRunSecrets(registered, scoped.inputs, targets.flows);
        const created = new FluxNodeRun(runId, { name: registered.name, specHash: registered.specHash, projectId: registered.projectId, flowId: registered.flowId, flowPath: registered.flowPath }, scoped, fluxNodeApiPath("runEvents", { runId }), now, texts, { owner: made.owner, inputNames });
        created.payer = made.payer;
        created.carriesAttemptId = made.carriesOn?.attemptId;
        run = created;
        activeScopes.set(scope, created);
        runs.add(created, registered, async () => {
          let released: Promise<void> | undefined;
          const release = (): Promise<void> => released ??= (async () => {
            try { await cleanup(); }
            catch (error) {
              runs.finalizationFailed(error);
              created.tell({ type: "step", flowId: registered.flowId, stepId: "execution.ownership", label: `Core could not release execution ownership (${error instanceof Error ? error.name : "unknown error"}).`, state: "failed" });
            }
          })();
          let result: FluxNodeRunResult;
          try { result = await finish(context, pipelines, runs, created, registered, release); }
          finally {
            await release();
            await made.carriesOn?.letGo();
          }
          created.end(result);
        }, key, made.home);
        return created;
      } catch (error) {
        try { await cleanup(); }
        catch (cleanupError) {
          runs.finalizationFailed(cleanupError);
          throw new AggregateError([error, cleanupError], "Core could not register the run and release execution ownership.");
        }
        if (unreadable && error === unreadable) return { unreadable };
        throw error;
      }
    });
    });
  };

  return {
    // Closing this FluxNode service stops the attempts it started without closing the shared AutomationStudioService (`./run-registry.ts`).
    close: () => runs.close(async () => { if (!closing.signal.aborted) closing.abort(new AutomationStudioTaskAttemptClosed()); }),
    recordingHome: () => flows.ownerProjectId(),
    async register(_caller, request) {
      if (!runs.accepting) return refuse(CLOSING);
      return await runs.track(async () => {
      const { spec, pipeline } = request;
      const badSpec = spec === undefined ? undefined : fluxNodeSpecRefusal(spec);
      if (badSpec) return refuse(badSpec);
      if (pipeline !== undefined && spec === undefined) {
        const bindings = await fluxNodeSecretBindings({ pipeline }, {}, flows);
        if (bindings.problem) return refuse({ code: "invalid_request", message: bindings.problem });
      }
      const done = spec !== undefined && pipeline === undefined ? await flows.register(spec) : pipeline !== undefined && spec === undefined ? await flows.registerPipeline(pipeline) : undefined;
      if (!done) return refuse({ code: "invalid_request", message: "Give exactly one of spec and pipeline." });
      return ok({ name: done.registered.name, specHash: done.registered.specHash, flowPath: done.registered.flowPath, created: done.created, ...(done.previousSpecHash === undefined ? {} : { previousSpecHash: done.previousSpecHash }) });
      });
    },

    async start(caller, request) {
      if (!runs.accepting) return refuse(CLOSING);
      const unread = await ready();
      if (unread) return refuse(unread);
      request = structuredClone(request);
      const owner = fluxNodeRunOwner(caller);
      return await runs.track(async () => {
      return await keys.start(request.idempotencyKey === undefined ? undefined : fluxNodeKeySlot(owner, request.idempotencyKey), async () => {
      const badSpec = request.spec === undefined ? undefined : fluxNodeSpecRefusal(request.spec);
      if (badSpec) return refuse(badSpec);
      if (source.hosts && request.spec !== undefined && request.spec.runtime !== source.hosts.domainId) return refuse({ code: "invalid_request", message: "This FluxNode must explicitly name the runtime served by this instance's managed host pool." });
      if (request.pipeline !== undefined) {
        const bindings = await fluxNodeSecretBindings({ pipeline: request.pipeline }, request.inputs ?? {}, flows);
        if (bindings.problem) return refuse({ code: "invalid_request", message: bindings.problem });
      }
      const problem = request.resumeHandle === undefined ? await fluxNodeContextRefusal(homeAccess, caller, request.context) : undefined;
      if (problem) return refuse(problem);
      // A resume asked for again is the run it started, whatever the run it resumed would need to be resumed now (its
      // secret inputs, once Core has restarted): its request names no inputs, so its identity needs no target.
      if (request.resumeHandle !== undefined) {
        const started = runs.keyed(owner, request.idempotencyKey, fluxNodeRequestIdentity(request, []).projection);
        if (started === "conflict") return refuse(KEY_CONFLICT);
        if (started) return ok(runs.get(started.runId)!.run.state());
      }
      const target = await fluxNodeTargetOf({ service: source.service, homes, runs, startLocationOf, ofFlow }, caller, request);
      if ("refusal" in target) return refuse(target.refusal);
      // A resume works on in the first run's home: still only while the person may use it.
      const homeLost = request.resumeHandle !== undefined && target.home !== undefined ? await fluxNodeHomeRefusal(homeAccess, caller, target.home, "context.home") : undefined;
      if (homeLost) return refuse(homeLost.code === "invalid_request" ? { code: "invalid_request", message: "This run's home project is not one you may use now, so it cannot be continued." } : homeLost);
      if (source.hosts && !isRegisteredPipeline(target.registered) && target.registered.spec.runtime !== source.hosts.domainId) return refuse({ code: "invalid_request", message: "This FluxNode must explicitly name the runtime served by this instance's managed host pool." });
      const unservedHere = unserved(target.registered);
      if (unservedHere) return refuse({ code: "invalid_request", message: unservedHere });
      const issues = inputIssuesOf(target.registered, target.carried.inputs);
      if (issues.length) return refuse({ code: "invalid_inputs", message: "The inputs do not fit this FluxNode.", issues });
      if (isRegisteredPipeline(target.registered) && !source.service.runDatasets.available) return refuse({ code: "invalid_request", message: "A pipeline requires immutable source snapshot storage before it can start." });
      const targets = await fluxNodeExecutionTargets(target.registered, flows);
      if ("problem" in targets) return refuse({ code: "invalid_request", message: targets.problem.message });
      if (source.hosts) {
        for (const [name, specHash] of Object.entries(targets.targets ?? {})) {
          const resolved = await targets.flows.find(name, specHash);
          if ("missing" in resolved) return refuse({ code: "invalid_request", message: "A resolved FluxNode target is unavailable." });
          if (!isRegisteredPipeline(resolved.found) && resolved.found.spec.runtime !== source.hosts.domainId) return refuse({ code: "invalid_request", message: "Every FluxNode must explicitly name the runtime served by this instance's managed host pool." });
        }
      }
      const bindings = await fluxNodeSecretBindings(target.registered, target.carried.inputs, targets.flows, {
        privateDataset: async (snapshotId) => (await source.service.runDatasets.readImmutableSnapshotPage({ projectId: target.registered.projectId, snapshotId, limit: 1 })) !== null
      });
      if (bindings.problem) return refuse({ code: "invalid_request", message: bindings.problem });
      const identity = fluxNodeRequestIdentity(request, bindings.pointers);
      const previous = runs.keyed(owner, request.idempotencyKey, identity.projection);
      if (previous === "conflict") return refuse(KEY_CONFLICT);
      if (previous) return ok(runs.get(previous.runId)!.run.state());
      const claim = request.idempotencyKey === undefined ? undefined : await keys.claim(target.registered.projectId, caller, request.idempotencyKey, identity);
      if (claim === "conflict") return refuse(KEY_CONFLICT);
      // Recheck after the serialized durable claim: concurrent starts must not both launch an execution.
      const keyed = runs.keyed(owner, request.idempotencyKey, identity.projection);
      if (keyed) return keyed === "conflict" ? refuse(KEY_CONFLICT) : ok(runs.get(keyed.runId)!.run.state());
      if (claim === "busy") return refuse({ code: "invalid_request", message: "Another live or unverified engine owns this keyed execution. Continue through its owning engine before starting it here." });
      const made: Made = { owner, payer: caller.principal === "person" ? fluxNodeModelCaller(caller, OWNER) : undefined, home: target.home };
      // A carried-on attempt is let go of before its run is told as ended, so a resume made at once finds it free.
      let workOver: () => void = () => undefined;
      const over = new Promise<void>((resolve) => { workOver = resolve; });
      let letGo: () => void = () => undefined;
      const released = new Promise<void>((resolve) => { letGo = resolve; });
      if (target.carriesOn) made.carriesOn = { attemptId: target.carriesOn.attemptId, letGo: async () => {
        workOver();
        await released;
      } };
      const launching = () => launch(target.registered, target.carried, request.idempotencyKey === undefined || !claim ? undefined : { key: request.idempotencyKey, request: identity.projection, scope: claim.scope }, targets.targets, made);
      // A resume of a run whose attempt is known carries that attempt on, held until the run ends (`./carry-on/`).
      const carried = target.carriesOn === undefined ? { launched: await launching() } : await carryOns.launch(source.service,{ ...target.carriesOn, addUsd: request.addBudgetUsd ?? 0 }, launching, async (going) => {
        // The run this resume made says when its work is over; one already going, which another door started, when it has ended.
        if (going && !("unreadable" in going)) await Promise.race([over, runs.get(going.runId)?.finished]);
      }, letGo);
      if ("refused" in carried) return refuse({ code: "invalid_request", message: carried.refused.say, issues: [{ path: "/resumeHandle", code: `resume.${carried.refused.code}`, message: carried.refused.say }] });
      const run = carried.launched;
      if (!run) return refuse({ code: "invalid_request", message: runs.accepting ? "Another live or unverified engine owns this execution. Continue through its owning engine before starting it here." : "The FluxNode service is closing." });
      if ("unreadable" in run) return refuse({ code: "invalid_request", message: run.unreadable.message });
      return ok(run.state());
      });
      });
    },

    async get(caller, runId) {
      const unread = await ready();
      if (unread) return refuse(unread);
      const held = runs.visible(caller, runId);
      return held ? ok(held.run.state()) : refuse(NO_RUN);
    },

    async events(caller, runId, afterSeq, signal) {
      const unread = await ready();
      if (unread) return refuse(unread);
      const held = runs.visible(caller, runId);
      return held ? ok(fluxNodeEventStream(held.run, afterSeq, signal)) : refuse(NO_RUN);
    },

    async answer(caller, runId, answer) {
      const unread = await ready();
      if (unread) return refuse(unread);
      const held = runs.visible(caller, runId);
      if (!held) return refuse(NO_RUN);
      // A person at a panel or a paired client answered, or a program did (an API key's, or the local owner's SDK).
      const refused = held.run.answer(answer, caller.principal === "person" && caller.via !== "api_key");
      return refused ? refuse(refused) : ok({ accepted: true as const });
    },

    async stop(caller, runId, request) {
      const unread = await ready();
      if (unread) return refuse(unread);
      const held = runs.visible(caller, runId);
      if (!held) return refuse(NO_RUN);
      if (held.run.result) return refuse({ code: "run_ended", message: "This run has already ended." });
      // A person's own Stop can be carried on from (`./result-of.ts`); the program's is final. It is written to the run's trace before it takes effect (`./run-control/trace.ts`).
      fluxNodeRecordRunControl(held.run, { action: "cancel", reason: request.reason ?? null, byPerson: caller.principal === "person" });
      held.run.stop(request.reason, caller.principal === "person");
      await settledWithin(held.finished, source.stopWaitMs ?? STOP_WAIT_MS);
      return ok(held.run.state());
    },

    async control(caller, runId, request) {
      const unread = await ready();
      if (unread) return refuse(unread);
      const held = runs.visible(caller, runId);
      if (!held) return refuse(NO_RUN);
      const refused = await fluxNodeRunControl(source.service, held.run, request);
      return refused ? refuse(refused) : ok(held.run.state());
    },

    async list(caller, query) {
      const unread = await ready();
      if (unread) return refuse(unread);
      return ok(runs.list(caller, query));
    },

    async evidence(caller, runId) {
      const unread = await ready();
      if (unread) return refuse(unread);
      const held = runs.visible(caller, runId);
      return held ? ok(await fluxNodeRunEvidence(source.service, held.run, (attemptId) => runs.segmentsOf(attemptId))) : refuse(NO_RUN);
    },

    async exportFlow(caller, name, request) {
      if (!runs.accepting) return refuse(CLOSING);
      return await runs.track(async () => {
      // A FluxNode living in a home project exports from there, a home checked as a run's is (`./homes/home-refusal.ts`).
      const home = request.home?.projectId;
      const unhomed = home === undefined ? undefined : await fluxNodeHomeRefusal(homeAccess, caller, home, "home");
      if (unhomed) return refuse(unhomed);
      const found = await homes.of(home).find(name, request.specHash);
      if ("missing" in found) return refuse(found.missing === "name" ? { code: "unknown_fluxnode", message: "No FluxNode has that name." } : { code: "unknown_spec_hash", message: "That FluxNode has no spec with that hash." });
      return await fluxNodeFlowExport(source.service, runs, pins, found.found, request, now());
      });
    },

    async exportFlowById(caller, request) {
      if (!runs.accepting) return refuse(CLOSING);
      return await runs.track(async () => await fluxNodeExportOfFlow({ ...ofFlow, ...homeAccess, service: source.service, pins, runs, now }, caller, request));
    },

    async importFlow(caller, request) {
      if (!runs.accepting) return refuse(CLOSING);
      return await runs.track(async () => await fluxNodeImportFlow({ ...homeAccess, service: source.service, homes, pins, now }, caller, request));
    },

    async startRecording(caller, request) {
      if (!runs.accepting) return refuse(CLOSING);
      return await runs.track(async () => await fluxNodeStartRecording(recordingsSource(), caller, request));
    },

    async stopRecording(caller, request) {
      if (!runs.accepting) return refuse(CLOSING);
      return await runs.track(async () => await fluxNodeStopRecording(recordingsSource(), caller, request));
    },

    async describeRecording(caller, recordingId, request) {
      if (!runs.accepting) return refuse(CLOSING);
      return await runs.track(async () => await fluxNodeDescribeRecording(recordingsSource(), caller, recordingId, request));
    },

    async listRecordings(caller, query) {
      return await fluxNodeListRecordings(recordingsSource(), caller, query);
    },

    async deleteRecordings(caller, request) {
      if (!runs.accepting) return refuse(CLOSING);
      return await runs.track(async () => await fluxNodeDeleteRecordings(recordingsSource(), caller, request));
    }
  };

  function recordingsSource(): FluxNodeRecordingsSource {
    return {
      ...homeAccess,
      service: source.service,
      clientGateway: source.clientGateway,
      clientGatewayBridge: source.clientGatewayBridge,
      ownerProjectId: () => flows.ownerProjectId(),
      now
    };
  }
}

function inputIssuesOf(registered: FluxNodeRegistered, inputs: JsonObject): FluxNodeIssue[] {
  return isRegisteredPipeline(registered) ? pipelineInputIssues(registered.pipeline, inputs) : inputIssues(registered.spec, inputs);
}

function inputIssues(spec: FluxNodeSpec, inputs: JsonObject): FluxNodeIssue[] {
  const issues = checkFluxNodeRunInputs(spec, inputs);
  if (issues.length) return issues;
  const goal = fillFluxNodeGoal(spec.goal, inputs);
  return goal.ok ? [] : goal.issues;
}

/** Runs the attempt and ends the run with its result. Never rejects: a throw ends the run `failed` (`run_failed`), unless a Stop was asked for, which stays a stop. */
async function finish(context: FluxNodeRunContext, pipelines: FluxNodePipelineContext, runs: FluxNodeRunRegistry, run: FluxNodeRun, registered: FluxNodeRegistered, settled: () => Promise<void>): Promise<FluxNodeRunResult> {
  const resumeHandle = runs.resumeHandleOf(run.runId);
  try {
    const outcome = isRegisteredPipeline(registered) ? await runFluxNodePipeline(pipelines, run, registered, resumeHandle) : await runFluxNode(context, run, registered, resumeHandle, settled);
    if (outcome.learned) runs.learned(registered.flowId, outcome.learned);
    if (outcome.judgeDigest !== undefined && outcome.result.status === "achieved" && outcome.result.verdict.by === "judge") runs.judged(registered.flowId, outcome.judgeDigest);
    return outcome.result;
  } catch (error) {
    if (!run.stopRequested) run.tell({ type: "step", flowId: registered.flowId, stepId: "fluxnode.run", label: `Core could not run this FluxNode (${error instanceof Error ? error.name : "unknown error"}).`, state: "failed" });
    const endedAt = context.now();
    const failed = run.stopRequested ? undefined : { code: "run_failed" as const, cause: `Core could not run this FluxNode (${error instanceof Error ? error.name : "unknown error"}).` };
    return isRegisteredPipeline(registered)
      ? fluxNodePipelineResult({ run, registered, status: "stopped", failed, path: "replayed", cost: { calls: 0, tokens: 0, usd: 0 }, resumeHandle, endedAt })
      : await fluxNodeResultOf({ run, spec: registered.spec, inputs: run.carried.inputs, answered: undefined, bridge: undefined, owner: context.service, resumeHandle, endedAt, failed });
  }
}

/** The default webhook POST: the runtime's own `fetch`. */
const postWithGlobalFetch: PipelineFetch = async (url, init) => await fetch(url, { method: init.method, headers: init.headers, body: init.body, ...(init.signal === undefined ? {} : { signal: init.signal }) });

async function settledWithin(work: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([work.then(() => undefined, () => undefined), new Promise<void>((resolve) => { timer = setTimeout(resolve, ms); })]);
  if (timer !== undefined) clearTimeout(timer);
}
