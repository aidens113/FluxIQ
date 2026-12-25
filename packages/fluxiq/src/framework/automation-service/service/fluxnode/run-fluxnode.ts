// One FluxNode run (fluxnode-plan, "FluxNode"): an Answer First attempt, through the service's own
// `generateFlowBootstrapAdaptation` with the run's caller options (`./caller-options.ts`). The attempt
// loop is the engine's and is never copied here: replaying, repairing and exploring, retries, the act
// record, loop detection and the purse are all the attempt's. This only sets the run up, carries what
// the attempt asks of the program over the event stream, and reads its answer as the run's result.
//
// **The ending is the attempt's.** It ends with its result, its budget gone, or a stop; the program's
// Stop cancels the attempt through the Flow's build cancellation, and the attempt then ends stopped,
// with what it has. A Stop that comes before the attempt has registered is tried again until it
// lands or the attempt is over. `timeoutMs` is a Stop on a clock. An attempt that could not start
// because something needs setting up first (a missing model key: `../answer-first/setup/`) ends the run
// waiting for a person, in the setup step's own words (`waitingReason: "setup"`). So does one a refusal only a person
// can get past stopped part-way (a key rejected, an unknown model), with what it did and spent, read where it kept them
// by the id of the attempt the run opened (`./offline/kept-attempt.ts`). One with no client to act through,
// at its start or part way, ends waiting for the person to connect one (`waitingReason: "client"`,
// `../answer-first/client-wait/`), and resuming it carries the same attempt on.
//
// **A run a person holds keeps its host's place as long as the host allows** (t1131 H-3; `./hosts/held-allowance.ts`).
// Its attempt then stops where it stands and is kept, as a closing Core keeps it, and the run ends waiting for a person
// with its resume handle, so its browser, its Flow and its place go to the next run. Resuming it carries the attempt on.
//
// **Core closing under a run is no Stop** (`./run-registry.ts` `close`): the closing service stops the attempt where it
// stands and keeps it, and the run waits for a person with its handle (`./result-of.ts`). It never cancels the attempt as a
// Stop does. A run whose attempt could not start because Core is closing waits the same way. The attempt is noted on the
// run once its row is on the record (`FluxNodeRun.attemptKept`), so a Core killed under it is read back as that attempt cut off.
//
// **A run stopped before its attempt opened** did nothing and spent nothing, and ends stopped in those words, never as Core
// failing to run it. Where it was carrying an attempt on, its result is that attempt as it stood, so resuming it carries the
// same attempt on and never starts another; a carry-on sent to set something up before it opened is the same.
//
// **A Flow whose recordings the offline engine cannot run fails the run with that cause** (Core `AGENTS.md`, "the
// offline engine is never left out"; `./offline/engine-failed.ts`). The attempt raises it once its answer is stored, so
// the run reads that answer back where the attempt kept it and ends with what the attempt spent, its id, the `offline`
// block whose note says why, a failed step under the build's code, `flow_bootstrap.offline_engine_failed`, and the
// result's own `failed` status with `endingCode: "offline_engine_failed"` and that note as its `endingCause`.
//
// **The goal, filled with the inputs, is the Flow's instruction** (`./owner-flows.ts`): the words the
// attempt explores on. The inputs themselves go with the attempt, so a saved Flow replays on them.
//
// **A secret input is never among them** (`format: "secret"`, `./secrets/`). The goal names it instead of
// holding it, the attempt is given the other inputs, and the secrets travel beside the run
// (`runtime/run-secrets/`): a step bound to one resolves it where it runs, in exploration and replay
// alike, and every model request, step file, saved command and trace withholds it.
//
// **A pinned FluxNode's attempt works in a Flow beside the pinned one** (`./pin/`): it replays exactly the
// pinned version, still repairs and explores to the result, and what it changes is held as a proposal on
// the result (`pinned`), never saved over the pinned Flow.
//
// **Its lasting acts are its own execution's** (`./act-scope/`): the attempt carries only what this run's
// scope landed before, which is nothing for a new run. Records are written through by the attempt under
// their scope, independent of later runs and restarts; a continuation keeps the first attempt's task key.
//
// **Its `context`** (t1114 I-2, `./run-context/`) is what the chat door passes for the same task: the words
// identity, the one question at start, the recordings linked to the goal, the thread noted, humanness, what
// interpreting it cost and its data processing. A person's run is paid by that person (`run.payer`), and it
// runs in the environment it was admitted to (`runtimeOf`, `./runtime-view/`), on every call.

import { FLUXNODE_MIN_RETRIES, fillFluxNodeGoal, fluxNodeJudgeDigest, fluxNodeOverridesDigest, fluxNodeSecretInputs, type FluxNodeReasonerMode, type FluxNodeResolvedOptions, type FluxNodeResolvedOverrides, type FluxNodeRunResult, type FluxNodeSpec, type FluxNodeTeacherOnGapMode } from "@fluxiq/contracts/fluxnode";
import type { JsonValue } from "../../../../core/index.ts";
import type { AutomationStudioRuntimeView } from "../../../../runtime/automation-runtimes/index.ts";
import type { AutomationStudioLlmModelCaller } from "../../../../runtime/llm/index.ts";
import { runWithAutomationStudioRunOverrides } from "../../../../runtime/run-overrides/index.ts";
import { runWithAutomationStudioRunSecrets } from "../../../../runtime/run-secrets/index.ts";
import { runWithAutomationStudioRunSettings } from "../../../../runtime/run-settings/index.ts";
import { takePredictionSummary } from "../../../../runtime/next-action-prediction/index.ts";
import { ClientGatewayRuntimeTransport } from "../../../../runtime/index.ts";
import { SettingsCallerFrame, resolveSettingsForRun } from "../../../settings/index.ts";
import { AutomationStudioHeldRunAllowance } from "../../run-control/index.ts";
import type { AutomationStudioService } from "../../service.ts";
import { automationStudioAnswerFirstTaskKey } from "../answer-first/task-key/index.ts";
import type { AutomationStudioAnswerFirstSetupNeeded } from "../answer-first/setup/index.ts";
import type { AutomationStudioGenerateFlowBootstrapAdaptationAnswered } from "../flow-bootstrap-commands/index.ts";
import { fluxNodeActScope } from "./act-scope/index.ts";
import { fluxNodeCallerKey } from "./caller-key.ts";
import { fluxNodeCallerOptions } from "./caller-options.ts";
import { fluxNodeCheckBridge, fluxNodePersonSink, fluxNodeStepEvents, type FluxNodeCheckBridge } from "./events/index.ts";
import type { FluxNodeRun } from "./fluxnode-run.ts";
import type { FluxNodeHomes } from "./homes/index.ts";
import type { FluxNodeRegisteredSpec } from "./owner-flows.ts";
import { automationStudioAnswerFirstConnectOfAnswer } from "../answer-first/client-to-connect/index.ts";
import { AutomationStudioTaskAttemptPlace, automationStudioServiceTaskAttemptsOf } from "../answer-first/attempt-in-flight/index.ts";
import { FLUXNODE_OFFLINE_ENGINE_FAILED, fluxNodeKeptAttempt, fluxNodeOfflineEngineFailed, fluxNodeOfflineResult, fluxNodeOfflineRows, fluxNodeOfflineSettingsOf, type FluxNodeOfflineRows } from "./offline/index.ts";
import { fluxNodeRunPin, type FluxNodePins } from "./pin/index.ts";
import { buildFluxNodePredictionSummary } from "./prediction-summary.ts";
import { fluxNodeResultOf } from "./result-of.ts";
import { fluxNodeCallerSettingsLayers, fluxNodeResolvedSettingsView, fluxNodeRunOverridesFrame, fluxNodeRunSettingsProvenance } from "./overrides-frame.ts";
import { fluxNodeAttemptRequest, fluxNodeNoteConversation } from "./run-context/index.ts";
import { fluxNodeSessionRuns } from "./run-control/index.ts";
import { fluxNodeInputsWithoutSecrets, fluxNodeSecretGoalInputs } from "./secrets/index.ts";
import { runFluxNodeSymbolic, type FluxNodeSymbolicRuntimeBinding, type FluxNodeSymbolicRuntimePort, type FluxNodeSymbolicRuntimeRequest, type SymbolicLlmCompleter } from "./symbolic/index.ts";
import type { FluxNodeHostPool } from "./hosts/index.ts";

export type { FluxNodeSymbolicRuntimeBinding, FluxNodeSymbolicRuntimePort, FluxNodeSymbolicRuntimeRequest, SymbolicLlmCompleter };

/** Why a run Core closed under stopped, beside the words its result waits with. */
const CORE_CLOSING = "FluxIQ is closing.";

/** How often a Stop that found no attempt registered yet is tried again. */
const STOP_RETRY_MS = 25;

export type FluxNodeRunContext = {
  service: AutomationStudioService;
  flows: Pick<FluxNodeHomes, "instruct">;
  /** Who the attempt's model calls are made for when the run has no payer of its own; their key pays. */
  modelCaller: AutomationStudioLlmModelCaller;
  /** Where the attempt starts, in the bound domain's own spelling, or nothing to explore where the target stands. */
  startLocationOf: (spec: FluxNodeSpec) => string | undefined;
  /** How long a `person_needed` event waits for the program's answer before the run waits for a person instead. */
  personWaitMs: number;
  /** How long the host these runs work on keeps its place for one a person holds. Absent, as long as it is held. */
  heldAllowanceMs?: number | undefined;
  /** The judge-part digest of the latest run on this Flow that a judge confirmed, when one did. */
  judgedWith?: ((flowId: string) => string | undefined) | undefined;
  /** The FluxNodes' pins (`./pin/`). Absent, no run is pinned. */
  pins?: Pick<FluxNodePins, "begin" | "settleUnpinned"> | undefined;
  hosts?: Pick<FluxNodeHostPool, "domainId" | "run"> | undefined;
  /** The environment a spec's runtime runs in (`./runtime-view/`): a view, or nothing for the bound one. Throws for a runtime nothing serves. */
  runtimeOf?: ((spec: FluxNodeSpec) => AutomationStudioRuntimeView | undefined) | undefined;
  /** Optional symbolic Connections Engine host; required when `reasoner` resolves to `"symbolic"`. */
  symbolic?: FluxNodeSymbolicRuntimePort | undefined;
  /** Optional structural LLM completer forwarded to symbolic hybrid adapters (`teacher` and `goal_compiler`). */
  llmCompleter?: SymbolicLlmCompleter | undefined;
  /** Aborted when this FluxNode service closes, stopping attempts it started without closing the shared AutomationStudioService. */
  closing?: AbortSignal | undefined;
  now: () => number;
};

export type FluxNodeRunOutcome = {
  result: FluxNodeRunResult;
  /** The learned Flow the attempt saved, when it saved one. A pinned run's is a proposal's, so none. */
  learned?: { candidateId: string; revision?: number | undefined; digest?: string | undefined } | undefined;
  /** This run's judge-part digest of its overrides, to record when a judge confirmed it. */
  judgeDigest?: string | undefined;
};

export async function runFluxNode(context: FluxNodeRunContext, run: FluxNodeRun, registered: FluxNodeRegisteredSpec, resumeHandle: string, settled?: () => Promise<void>): Promise<FluxNodeRunOutcome> {
  if (!context.hosts) return await runAttempt(context, run, registered, resumeHandle);
  if (registered.spec.runtime !== context.hosts.domainId) throw new Error("managed_host.runtime_mismatch: The FluxNode must explicitly name this pool's runtime.");
  const stopping = new AbortController();
  run.whenStopped(() => stopping.abort(new Error("The FluxNode was stopped.")));
  let began = false;
  const hosted = async (signal: AbortSignal): Promise<FluxNodeRunOutcome> => {
    began = true;
    const abort = (): void => run.stop("The run's managed host is stopping.");
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    try { return await runAttempt(context, run, registered, resumeHandle); }
    finally {
      try { await settled?.(); }
      finally { signal.removeEventListener("abort", abort); }
    }
  };
  try {
    return await context.hosts.run(run.runId, registered.projectId, stopping.signal, hosted);
  } catch (error) {
    // Stopped as it waited for a host: nothing of it ran, and it ends stopped as any run does (header).
    if (began || !run.stopRequested) throw error;
    return await runAttempt(context, run, registered, resumeHandle);
  }
}

const EMPTY_OVERRIDES: FluxNodeResolvedOverrides = { prompts: {}, judgeCriteria: [], tools: {}, models: {}, deadlines: {}, retryWaits: {}, pace: {}, predictionPolicy: {}, repeatPolicy: {} };

async function runAttempt(context: FluxNodeRunContext, run: FluxNodeRun, registered: FluxNodeRegisteredSpec, resumeHandle: string): Promise<FluxNodeRunOutcome> {
  const { spec } = registered;
  const inputs = run.carried.inputs;
  const asked = run.carried.context;
  const secrets = fluxNodeSecretInputs(spec.inputs, inputs);
  const goal = fillFluxNodeGoal(spec.goal, fluxNodeSecretGoalInputs(inputs, secrets.names));
  if (!goal.ok) throw new Error(`fluxnode.goal_unfilled: ${goal.issues.map((issue) => issue.code).join(", ")}`);
  const start = context.startLocationOf(spec);
  const taskId = automationStudioAnswerFirstTaskKey({
    instructionText: goal.value,
    startLocation: start,
    ...(asked?.taskIdentity === "words" ? {} : { callerKey: run.carried.taskKey ?? fluxNodeCallerKey({ name: spec.name, specHash: registered.specHash }) })
  });
  const callerLayers = fluxNodeCallerSettingsLayers({ context: asked, spec, run: run.carried });
  const resolvedSettings = await SettingsCallerFrame.within(
    callerLayers,
    async () => await resolveSettingsForRun(context.service, {
      projectId: registered.projectId,
      flowId: registered.flowId,
      taskId,
      ...(run.owner.principal === "person" ? { personId: run.owner.actorUserId } : {})
    })
  );
  const { options, rawRetries, overrides: resolvedOverrides, hasOverrides } = fluxNodeResolvedSettingsView(resolvedSettings, { specOverrides: spec.overrides, runOverrides: run.carried.overrides });
  const resolvedReasoner = resolvedSettings["reasoner"]?.value;
  const reasoner: FluxNodeReasonerMode = resolvedReasoner === "symbolic" || resolvedReasoner === "llm" ? resolvedReasoner : (options.reasoner ?? "llm");
  const resolvedTeacherOnGap = resolvedSettings["teacherOnGap"]?.value;
  const teacherOnGap: FluxNodeTeacherOnGapMode = resolvedTeacherOnGap === "auto" || resolvedTeacherOnGap === "off" ? resolvedTeacherOnGap : (options.teacherOnGap ?? "auto");
  const symbolicOptions: FluxNodeResolvedOptions = { ...options, reasoner, teacherOnGap };
  run.budgetUsd = options.budgetUsd;
  const digest = await fluxNodeOverridesDigest(resolvedOverrides);
  const judgeDigest = await fluxNodeJudgeDigest(resolvedOverrides);
  run.overridesDigest = hasOverrides ? digest : undefined;
  const frame = fluxNodeRunOverridesFrame(resolvedOverrides, options.retries, run.overridesDigest);
  // A Flow last judged on other criteria is judged again, since an exact replay is otherwise taken without the judge.
  const judgeChanged = (context.judgedWith?.(registered.flowId) ?? (await fluxNodeJudgeDigest(EMPTY_OVERRIDES))) !== judgeDigest;
  const bridge = spec.outputs !== undefined || spec.hasCheck ? fluxNodeCheckBridge(run, spec, inputs) : undefined;
  const pinned = await context.pins?.begin(registered, options.mode, run.runId);
  // The Flow the attempt works in: the FluxNode's own, or beside it while it is pinned.
  const on: FluxNodeRegisteredSpec = pinned ? { ...registered, flowId: pinned.flowId } : registered;
  const conversation = asked?.conversationId !== undefined && context.service.conversations.available
    ? { conversations: context.service.conversations, projectId: on.projectId, flowId: on.flowId, conversationId: asked.conversationId }
    : undefined;
  const personAsk = fluxNodePersonSink(run, resolvedOverrides.deadlines.personWaitMs ?? context.personWaitMs, context.now, conversation);
  const actScope = run.carried.actScope ?? fluxNodeActScope({ runId: run.runId });
  const runtime = context.runtimeOf?.(spec);
  const effectiveOptions =
    options.mode === "explore" &&
    options.prediction === "speculate_exec" &&
    resolvedOverrides.predictionPolicy.allowInExplore !== true
      ? { ...options, prediction: "speculate_prep" as const }
      : options;
  const callerOptions = fluxNodeCallerOptions({
    spec, specHash: registered.specHash, runId: run.runId, actScope, taskKey: run.carried.taskKey, options: effectiveOptions, inputs: fluxNodeInputsWithoutSecrets(inputs, secrets.names), bridge, personAsk, judgeChanged, pinned: pinned?.replaysPin, runOverrides: frame,
    predictionPolicy: resolvedOverrides.predictionPolicy,
    repeatPolicy: resolvedOverrides.repeatPolicy,
    words: asked?.taskIdentity === "words", runtime
  });
  // A words-keyed run gives the attempt no key; the binding's marker stays (`./caller-key.ts`).
  run.carried.taskKey = callerOptions.taskKey ?? run.carried.taskKey;
  const applied: Record<string, { value?: JsonValue; why: string }> = {};
  if (rawRetries < FLUXNODE_MIN_RETRIES) applied["retries"] = { value: options.retries, why: `Retries are at least ${FLUXNODE_MIN_RETRIES}.` };
  if (callerOptions.judge !== undefined && callerOptions.judge !== options.judge) {
    applied["judge"] = {
      value: callerOptions.judge,
      why: judgeChanged && options.judge !== "off" ? "Judge criteria changed since the last judged run." : "Declared outputs have no check function, so auto runs the judge."
    };
  }
  const runSettings = fluxNodeRunSettingsProvenance(resolvedSettings, applied);
  run.settings = runSettings;
  const settings = fluxNodeOfflineSettingsOf(runSettings);
  if (reasoner === "symbolic") {
    return await runFluxNodeSymbolic({
      context,
      modelCaller: run.payer ?? context.modelCaller,
      run,
      registered,
      on,
      spec,
      goalText: goal.value,
      strippedInputs: fluxNodeInputsWithoutSecrets(inputs, secrets.names),
      secretNames: secrets.names,
      secretValues: secrets.values,
      callerLayers,
      resolvedSettings,
      frame,
      options: symbolicOptions,
      resolvedOverrides,
      actScope,
      runtime,
      offlineSettings: settings,
      pinned,
      resumeHandle,
      judgeDigest
    });
  }
  // The clients the run may act in: the one it names, and only a person's own (`runtime/client-gateway-transport.ts`).
  const acting = { ...(asked?.clientSessionId === undefined ? {} : { sessionId: asked.clientSessionId }), ...(run.owner.principal === "person" ? { operatorUserId: run.owner.actorUserId } : {}) };
  const attempt = { over: false };
  const stopListening = fluxNodeStepEvents(run);
  const stopSessions = fluxNodeSessionRuns(run, on);
  const offline = fluxNodeOfflineRows(on);
  const timer = options.timeoutMs === undefined ? undefined : setTimeout(() => run.stop("The run's time ran out."), options.timeoutMs);
  let answered: AutomationStudioGenerateFlowBootstrapAdaptationAnswered | undefined;
  let setup: { say: string } | undefined;
  let engineFailed = false;
  let parked = false;
  // The attempt the engine opens, by its id (`../answer-first/interrupted/`, reached as the evidence reaches the store).
  const { AutomationStudioAnswerFirstOpenedAttempt } = await import("../answer-first/interrupted/index.ts");
  const opened = new AutomationStudioAnswerFirstOpenedAttempt((attemptId) => run.attemptKept(attemptId));
  const allowance = context.heldAllowanceMs === undefined ? undefined : new AutomationStudioHeldRunAllowance(context.heldAllowanceMs, () => { parked = true; });
  try {
    if (!run.stopRequested) {
      await SettingsCallerFrame.within(callerLayers, async () => await runWithAutomationStudioRunSettings(resolvedSettings, async () => await runWithAutomationStudioRunSecrets(secrets.values, async () => await runWithAutomationStudioRunOverrides(frame, async () => {
        await context.flows.instruct(on, goal.value, asked?.evidence?.recordingIds);
        if (asked?.conversationId !== undefined && !(await fluxNodeNoteConversation(context.service, on.projectId, asked.conversationId, on.flowId))) {
          run.tell({ type: "step", flowId: on.flowId, stepId: "fluxnode.conversation", label: "Core could not note this run on its chat thread, so the thread may not show it. The run goes on.", state: "failed" });
        }
        if (run.stopRequested) return;
        // Core closing stops the attempt itself, and keeps it (header); only a Stop cancels it.
        run.whenStopped(() => { if (!run.interruptedByClose) cancelUntilLanded(context.service, on, attempt); });
        const call = async () => await context.service.generateFlowBootstrapAdaptation({
          projectId: on.projectId, flowId: on.flowId, caller: run.payer ?? context.modelCaller, authoringMode: "answer-first",
          ...fluxNodeAttemptRequest(spec, asked), ...(start === undefined ? {} : { startLocation: start })
        }, callerOptions);
        const engine = async () => await AutomationStudioTaskAttemptPlace.withClosing(context.closing, async () => await AutomationStudioAnswerFirstOpenedAttempt.within(opened, async () => await AutomationStudioHeldRunAllowance.within(allowance, call)));
        let generated: Awaited<ReturnType<typeof engine>>;
        try {
          generated = Object.keys(acting).length ? await ClientGatewayRuntimeTransport.actingFor(acting, engine) : await engine();
        } catch (error) {
          // The Flow has recordings and the offline engine could not run it on them: the run fails with that cause,
          // after its attempt's answer was stored (header). Any other throw is Core failing, which the caller ends.
          if (!fluxNodeOfflineEngineFailed(error)) {
            // Stopped before its attempt opened (header): one that opened answers a Stop with how it ended.
            if (run.stopRequested && (error as { name?: unknown } | null)?.name === "AbortError") return;
            // Its attempt could not start because Core is closing: the run waits to be carried on (header).
            if (automationStudioServiceTaskAttemptsOf(context.service).closing.signal.aborted || context.closing?.aborted) {
              run.interrupt(CORE_CLOSING);
              return;
            }
            throw error;
          }
          engineFailed = true;
          return;
        }
        answered = generated.status === "answered" ? generated : undefined;
        // The segment this run ran: a carried-on attempt's evidence finds its earlier segments by it (`./evidence/flow-runs.ts`).
        if (answered?.attempt.runId !== undefined) run.segmentRunId = answered.attempt.runId;
        // A setup step travels under the result type (`../answer-first/setup/setup-needed.ts`); read by its status, without loading the attempt from here.
        setup = (generated as { status?: unknown }).status === "setup_needed" ? generated as unknown as AutomationStudioAnswerFirstSetupNeeded : undefined;
      }))));
    }
  } finally {
    attempt.over = true;
    stopListening();
    stopSessions();
    offline.stop();
    if (timer !== undefined) clearTimeout(timer);
  }
  if (engineFailed) return await offlineEngineFailed({ attemptId: opened.attemptId, context, run, registered, on, spec, inputs, bridge, resumeHandle, offline, settings, pinned, mode: options.mode, judgeDigest });
  // A carry-on whose attempt never opened again is handed back and told as it stood (header); any other attempt without an answer is read where it was kept.
  const unopened = answered || !(setup || run.stopRequested) ? undefined : await carriedOnUnopened(on);
  const kept = answered || unopened ? undefined : await fluxNodeKeptAttempt(context.service, on, opened.attemptId ?? run.carriesAttemptId);
  // Its attempt worked in this run, rather than only being the one it was to carry on.
  const worked = kept !== undefined && opened.attemptId !== undefined;
  if (worked && kept.attempt.runId !== undefined) run.segmentRunId = kept.attempt.runId;
  const ended = await fluxNodeResultOf({ run, spec, inputs, answered: answered ?? unopened ?? kept, unopened: unopened !== undefined, bridge, owner: context.service, resumeHandle, endedAt: context.now(), setup, parked, connect: automationStudioAnswerFirstConnectOfAnswer(answered) });
  const prediction = buildFluxNodePredictionSummary(takePredictionSummary(context.service, opened.attemptId ?? answered?.attempt.attemptId ?? kept?.attempt.attemptId, answered ?? unopened ?? kept));
  const result = { ...ended, offline: fluxNodeOfflineResult({ simulation: answered?.attempt.simulation, rows: offline, settings, started: answered !== undefined || worked }), ...(prediction === undefined ? {} : { prediction }) };
  const pin = await fluxNodeRunPin({ run, registered, pins: context.pins, pinned, path: result.path, mode: options.mode });
  const learned = answered?.candidateId === undefined || pinned ? undefined : { candidateId: answered.candidateId, revision: answered.revision, digest: answered.digest };
  return { result: pin ? { ...result, pinned: pin } : result, ...(learned ? { learned } : {}), judgeDigest };
}

/**
 * The ending of a run whose Flow has recordings the offline engine could not run it on (header; `./offline/engine-failed.ts`):
 * the run fails with that cause, said on its stream by the engine's own `offline` row and by a failed step under the build's
 * code, and its result carries the attempt it kept (its id, path and spend), the `offline` block with the cause as its note,
 * and nothing to carry on. Its Flow is not taken as learned.
 */
async function offlineEngineFailed(given: {
  attemptId: string | undefined; context: FluxNodeRunContext; run: FluxNodeRun; registered: FluxNodeRegisteredSpec; on: FluxNodeRegisteredSpec; spec: FluxNodeSpec; inputs: FluxNodeRun["carried"]["inputs"];
  bridge: FluxNodeCheckBridge | undefined; resumeHandle: string; offline: FluxNodeOfflineRows; settings: Parameters<typeof fluxNodeOfflineResult>[0]["settings"];
  pinned: Parameters<typeof fluxNodeRunPin>[0]["pinned"]; mode: Parameters<typeof fluxNodeRunPin>[0]["mode"]; judgeDigest: string;
}): Promise<FluxNodeRunOutcome> {
  const { context, run, on } = given;
  const kept = await fluxNodeKeptAttempt(context.service, on, given.attemptId);
  if (kept?.attempt.runId !== undefined) run.segmentRunId = kept.attempt.runId;
  run.tell({ type: "step", flowId: on.flowId, stepId: FLUXNODE_OFFLINE_ENGINE_FAILED, label: "This run failed because the offline engine could not run the Flow on its recordings.", state: "failed" });
  const offline = fluxNodeOfflineResult({ simulation: kept?.attempt.simulation, rows: given.offline, settings: given.settings, started: true });
  // The cause is the engine's own note of why it could not run the Flow, else the build's plain words for the code.
  const cause = offline.note ?? "The offline engine could not run the Flow on its recordings.";
  const ended = await fluxNodeResultOf({ run, spec: given.spec, inputs: given.inputs, answered: kept, bridge: given.bridge, owner: context.service, resumeHandle: given.resumeHandle, endedAt: context.now(), failed: { code: "offline_engine_failed", cause } });
  const prediction = buildFluxNodePredictionSummary(takePredictionSummary(context.service, given.attemptId ?? kept?.attempt.attemptId, kept));
  const result = { ...ended, offline, ...(prediction === undefined ? {} : { prediction }) };
  const pin = await fluxNodeRunPin({ run, registered: given.registered, pins: context.pins, pinned: given.pinned, path: result.path, mode: given.mode });
  return { result: pin ? { ...result, pinned: pin } : result, judgeDigest: given.judgeDigest };
}

/** The attempt this run is carrying on, as it stood before, where it never opened again (header). */
async function carriedOnUnopened(on: FluxNodeRegisteredSpec): Promise<Pick<AutomationStudioGenerateFlowBootstrapAdaptationAnswered, "attempt" | "result"> | undefined> {
  const { automationStudioAnswerFirstCarryOnScope } = await import("../answer-first/carry-on/index.ts");
  const hold = automationStudioAnswerFirstCarryOnScope.getStore();
  if (!hold || hold.opened || hold.projectId !== on.projectId || hold.flowId !== on.flowId) return undefined;
  await hold.handBack();
  const { attempt, result } = hold.before;
  return { attempt, ...(result === undefined ? {} : { result }) };
}

/** Cancels the attempt on its Flow, again and again until one was registered to cancel or the attempt is over. */
function cancelUntilLanded(service: AutomationStudioService, registered: FluxNodeRegisteredSpec, attempt: { over: boolean }): void {
  if (attempt.over || service.buildCancellation.cancel(registered.projectId, registered.flowId)) return;
  setTimeout(() => cancelUntilLanded(service, registered, attempt), STOP_RETRY_MS);
}
