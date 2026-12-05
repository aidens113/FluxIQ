// FluxNode runs on the lending library (`../../answer-first/tests/fake-library.ts`), a kind of site none
// of the Lab's realistic scenarios is: one real service with a scripted model, and the FluxNode service
// over it, as a server builds it. The library gains one node a FluxNode needs: "Find loans" by a title,
// a read whose rows depend on its parameter, at both doors -- by hand (the attempt's exploration) and
// through the engine (a saved Flow's replay) -- so a replay with another input finds other rows. "Renew
// card" is at both doors too, a lasting act with no row, so a replay's act really lands (`engineCards`).

import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { FluxNodeEventAnswer, FluxNodeRunEvent, FluxNodeRunRequest, FluxNodeRunResult, FluxNodeRunStateBody, FluxNodeSpecInput } from "@fluxiq/contracts/fluxnode";
import { parseFluxNodeRunRequest } from "@fluxiq/contracts/fluxnode";
import type { JsonObject, JsonValue } from "../../../../../core/index.ts";
import type { AutomationStudioLlmEvidenceToolExecutionResult, AutomationStudioLlmTaskRequest } from "../../../../../runtime/llm/index.ts";
import type { AutomationStudioFlowTaskProcessing } from "../../../../../runtime/flow-authoring/draft/index.ts";
import { IoRegistry } from "../../../../../io/index.ts";
import { automationStudioDomainReadings } from "../../../../../runtime/domain-readings/index.ts";
import { AutomationStudioNativeNodeRuntime } from "../../../../../runtime/native-nodes/index.ts";
import { AUTOMATION_STUDIO_IMPORTER_SDK_VERSION, type AutomationNodeExecutionResult, type AutomationStudioActivityControlReader, type AutomationStudioNodeDefinition } from "../../../nodes/index.ts";
import { AutomationStudioService } from "../../../service.ts";
import { caller as modelCaller, mockProvider } from "../../../tests/service-bootstrap/tests/fixtures.ts";
import { automationStudioAnswerFirstAttemptPorts } from "../../answer-first/index.ts";
import { fakeLibrary, fakeLibraryBinding, judgedYes, LOOK_TOOL, RENEW_CARD, runNode, toolCall, type FakeLibrary, type FakeLibraryFault } from "../../answer-first/tests/fake-library.ts";
import { LOANS_OUTPUT } from "../../answer-first/tests/fake-library-engine.ts";
import { createFluxNodeService, createMemoryFluxNodeRunStore, type FluxNodeCaller, type FluxNodeService } from "../index.ts";
import { fluxNodePricedModels } from "./priced-models.ts";

export const FIND_LOANS = "domain.library.find_loans";
export const OWNER: FluxNodeCaller = { principal: "owner", policy: "FluxNodeRunner", via: "open_mode" };
/** A person signed in to the panel (t1114 I-2), whose runs are theirs alone and paid by their key. */
export const person = (actorUserId: string, actorSessionId = `session.${actorUserId}`): FluxNodeCaller => ({ principal: "person", policy: "FluxNodeRunner", via: "panel_session", actorUserId, actorSessionId });
const USAGE = { inputTokens: 10, outputTokens: 5, totalTokens: 15, estimatedCostUsd: 0.001 };
const LOCATION = { from: { location: "library://account" } };
const RUN_GUARD_MS = 90_000;

const FIND_NODE: AutomationStudioNodeDefinition = {
  schemaVersion: "0.1", id: FIND_LOANS, version: "1.0.0", label: "Find loans", description: "Find the loans whose title has the words given.", category: "action",
  source: { kind: "importer", domainId: "library", packageId: "library.find", implementationKey: FIND_LOANS },
  availability: { kind: "domain", domainId: "library" }, requiredRuntimeCapabilities: ["library.actions"], capabilities: { executable: true },
  inputs: [{ id: "in", label: "In", valueType: "any", required: false }],
  outputs: [{ id: "success", label: "Success", valueType: "any" }, { id: "records", label: "Records", valueType: "array" }],
  parameters: [{ id: "title", label: "Title", valueType: "string", required: false }, { id: "recordOutput", label: "Record output", valueType: "object", required: false }],
  safety: { requiredPermissions: [] }
};

/** "Renew card" at the engine's door too, so a saved Flow's replay of a lasting act really lands: a save with no row, as a file's Save is. */
const CARD_NODE: AutomationStudioNodeDefinition = {
  ...FIND_NODE, id: RENEW_CARD, label: "Renew card", description: "Renew the library card.",
  source: { kind: "importer", domainId: "library", packageId: "library.card", implementationKey: RENEW_CARD },
  outputs: [{ id: "success", label: "Success", valueType: "any" }],
  parameters: [{ id: "control", label: "Control", valueType: "string", required: false }]
};

/** The loans whose title has `words`, as a read shows them: every field a loan carries, so a test can give a loan more than a title and a due date. */
export function loansWith(library: FakeLibrary, words: unknown): JsonObject[] {
  const wanted = String(words ?? "").toLowerCase();
  return library.loans.filter((loan) => loan.title.toLowerCase().includes(wanted)).map((loan) => ({ ...loan }));
}

/** A model's decision to find loans by hand, keeping its rows through a record output a Flow can run again. */
export const findLoans = (title: JsonValue = { $input: "title" }, callId = "find"): JsonObject => runNode(callId, FIND_LOANS, { title, recordOutput: LOANS_OUTPUT }, [], { add: true });

/**
 * The title an attempt was asked to find, read from its instruction as a model reads it (`findLoansSpec`'s goal). A
 * script that answers several runs at once must answer each the run it was given: which of two concurrent calls of
 * one FluxNode explores, and which replays what it saved, is not fixed.
 */
export function titleAsked(request: AutomationStudioLlmTaskRequest): string {
  for (const { body } of request.context.instructions.instructions) {
    const asked = /whose title has (.+?) in it/u.exec(body)?.[1];
    if (asked !== undefined) return asked;
  }
  throw new Error("the attempt's instruction names no title to find");
}

/** A model's decision to find the loans with the title its instruction asks for, bound to the FluxNode's `title` input. */
export const findLoansAsked = (request: AutomationStudioLlmTaskRequest): JsonObject => findLoans({ $input: "title", test: titleAsked(request) });

type Decision = JsonObject | ((request: AutomationStudioLlmTaskRequest) => JsonObject | Promise<JsonObject>);
type Script = {
  script?: readonly Decision[];
  taskProcessing?: AutomationStudioFlowTaskProcessing;
  /**
   * What the declaration's own call reports costing, where a test's purse boundary must fall after a later act: a
   * one-line declaration is a far smaller call than a decision on a page. Absent, it costs what every call does.
   */
  declarationUsd?: number;
};

const DECLARE_CALL = "declare.result-processing";

/**
 * A FluxNode run has no chat reading to declare its processing, so the model declares it through the real tool, as
 * `./processing.test.ts` does; omitted declarations stay omitted. Action-only N/A may be declared before anything is
 * read. Data criteria bind to the captured schema, which the tool refuses to amend before a read, so they are declared
 * after the script's reads, just before its first completion.
 */
function declaredScript(given: Script): readonly Decision[] {
  const script = given.script ?? [];
  const process = given.taskProcessing === null ? null : given.taskProcessing?.process;
  if (process === undefined) return script;
  const declare = toolCall(DECLARE_CALL, "core.set_result_processing", { process, why: "Declare this fixture task's explicit instruction criteria before returning its result." });
  if (process === null) return [declare, ...script];
  const at = script.findIndex((decision) => typeof decision !== "function" && decision.kind === "complete");
  return at < 0 ? [...script, declare] : [...script.slice(0, at), declare, ...script.slice(at)];
}

export type FluxNodeLane = Awaited<ReturnType<typeof fluxNodeLane>>;

/** One service on one library, with the FluxNode service over it. */
export async function fluxNodeLane(cleanups: (() => Promise<void>)[], options: {
  personWaitMs?: number; /** How long the server keeps its place for a held run; absent, as a local one, it keeps holding. */ heldRunAllowanceMs?: number; hosts?: Parameters<typeof createFluxNodeService>[0]["hosts"]; /** Models the host resolves, each at its price per token (`./priced-models.ts`); absent, one model for everything. */ models?: Readonly<Record<string, number>>;
  /** The process's runtime registry the FluxNode service selects from (t1114 I-2); absent, the bound environment. */
  runtimes?: Parameters<typeof createFluxNodeService>[0]["runtimes"];
  /** The environment's scope checks the FluxNode service admits by (t1113's, bound by a host); absent, none. */
  environmentScope?: Parameters<typeof createFluxNodeService>[0]["environmentScope"];
  /** Whether a person may use a project they name as a home, as a host that serves people binds it; absent, a named home need only exist. */
  projectAccess?: Parameters<typeof createFluxNodeService>[0]["projectAccess"];
  /** The model shows that its reply is on its way before it answers or fails, as Core's own adapters do; absent, it gives no sign, as a provider Core does not know may. A function takes as long over it as it likes. */
  arriving?: boolean | ((progress: () => void) => Promise<void>);
  /** While `on`, the host resolves no model, as a Core with no model key configured. */
  noModel?: { on: boolean };
  /** Each FluxNode service keeps its run records in memory only, so a restart forgets them, as a Core whose records were lost: a retried key is then guarded by its durable claim alone. */
  forgetRuns?: boolean;
  /** The domain bundle's wording hook for a step's control (`nodes/importer-sdk.ts`): absent, the bundle has none. `engineSeen` is what the engine's press of "Renew card" read of it. */
  activityControlReader?: AutomationStudioActivityControlReader | undefined;
  /** What a call by hand answers instead, before anything else is asked of the library: a site that is in the way. */
  fault?: FakeLibraryFault | undefined;
  /** Awaited inside the engine's press of "Renew card" before it lands, so a test can hold two runs in flight together. */
  cardHold?: (() => Promise<void>) | undefined;
} = {}) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "fluxiq-fluxnode-"));
  /** Who each model resolution was made for: whose key paid. */
  const payers: unknown[] = [];
  const library = fakeLibrary(["Atlas of Rivers", "Birds of the Coast", "Clockmaking"]);
  const current: { script: readonly Decision[]; judge: unknown[]; decided: number; runId?: string; declarationUsd?: number | undefined } = { script: [], judge: [], decided: 0 };
  const requests: AutomationStudioLlmTaskRequest[] = [];
  /** The engine's own presses of "Find loans", with the title each ran with. */
  const engineFinds: unknown[] = [];
  /** The record output's label each engine press of "Find loans" ran with: which version of a Flow a replay ran. */
  const engineLabels: unknown[] = [];
  /** The engine's own presses of "Renew card": a saved Flow's replay landing its lasting act. */
  const engineCards: string[] = [];
  /** What each engine press of "Renew card" read of the bundle's `activityControlReader` while it ran, `none` where the run's scope has none. */
  const engineSeen: string[] = [];
  /** What an engine press of "Find loans" answers instead, or waits for: the site changed under a saved Flow. */
  const engine: { over?: ((parameters: Readonly<Record<string, unknown>>) => AutomationNodeExecutionResult | undefined | Promise<AutomationNodeExecutionResult | undefined>) | undefined } = {};
  let fluxNodes: FluxNodeService | undefined;
  const answer = async (request: AutomationStudioLlmTaskRequest): Promise<unknown> => {
    requests.push(request);
    if (request.metadata?.source === "instructionAuthority") return { response: { kind: "evidence_tool_decision", summary: "Read.", decision: { kind: "complete", result: { instructed: [] } } }, usage: USAGE };
    if (request.taskKind === "loop_verification") {
      const reply = current.judge.shift();
      return (typeof reply === "function" ? (reply as (asked: AutomationStudioLlmTaskRequest) => unknown)(request) : reply) ?? judgedYes(request);
    }
    const next = current.script[current.decided] ?? toolCall(`look.${current.decided}`, LOOK_TOOL, {});
    // Past the script nothing would end the attempt but its purse, so the program stops it, as a person would.
    if (current.decided >= current.script.length && fluxNodes) void stopRunning(fluxNodes, current.runId);
    current.decided += 1;
    const decision = typeof next === "function" ? await next(request) : next;
    const usage = decision.callId === DECLARE_CALL && current.declarationUsd !== undefined ? { ...USAGE, estimatedCostUsd: current.declarationUsd } : USAGE;
    return { response: { kind: "evidence_tool_decision", summary: "Scripted.", decision }, usage };
  };
  // The scripted model prices every call at what a call reports costing (`USAGE`), so a purse holds each call at what
  // it is then charged. A model that priced nothing used to be held at the most a call had reported, nothing before the
  // first; it is now held at Core's default model's rates for the request it sends (`runtime/llm/build-purse/priced.ts`,
  // t1056), which would tie these purses' boundaries to the size of each request rather than to the calls they pay for.
  const provider: ReturnType<typeof mockProvider> = { ...mockProvider(), estimateCostUsd: () => USAGE.estimatedCostUsd, runTask: async (request, execution) => {
    const progress = (): void => execution?.progress?.();
    if (options.arriving === true) progress();
    else if (options.arriving) await options.arriving(progress);
    return await answer(request);
  } };
  const priced = options.models ? fluxNodePricedModels(options.models, answer) : undefined;
  const byHand = fakeLibraryBinding(library, (call) => options.fault?.(call, library) ?? (call.value.node === FIND_LOANS ? foundByHand(library, call.value) : undefined));
  const makeService = () => {
    const service = new AutomationStudioService({
      dataDir, llmEvidenceRuntime: byHand,
      llmProviderResolver: (input) => {
        payers.push(input.caller);
        if (options.noModel?.on) return undefined;
        return priced ? priced.resolver(input) : { provider };
      }
    });
    service.bindNativeNodeRuntime(new AutomationStudioNativeNodeRuntime({ permissions: [], runtimeCapabilities: ["library.actions"] }).register(
    { schemaVersion: "0.1", sdkVersion: AUTOMATION_STUDIO_IMPORTER_SDK_VERSION, packageId: "library.find", packageVersion: "1.0.0", domainId: "library", nodes: [FIND_NODE] },
    { packageId: "library.find", packageVersion: "1.0.0", implementations: { [FIND_LOANS]: async ({ parameters }) => {
      engineFinds.push(parameters.title);
      engineLabels.push((parameters.recordOutput as JsonObject | undefined)?.label);
      const over = await engine.over?.(parameters);
      if (over) return over;
      const found: AutomationNodeExecutionResult = { status: "success", route: "success", outputs: { success: true }, effects: [{ type: "records.write", payload: { recordOutput: parameters.recordOutput ?? LOANS_OUTPUT, records: loansWith(library, parameters.title) } }] };
      return found;
    } } }
  ).register(
    { schemaVersion: "0.1", sdkVersion: AUTOMATION_STUDIO_IMPORTER_SDK_VERSION, packageId: "library.card", packageVersion: "1.0.0", domainId: "library", nodes: [CARD_NODE] },
    { packageId: "library.card", packageVersion: "1.0.0", ...(options.activityControlReader ? { activityControlReader: options.activityControlReader } : {}), implementations: { [RENEW_CARD]: async () => {
      engineSeen.push(String(automationStudioDomainReadings()?.activityControlReader?.({ control: { words: "seen in dispatch" } })?.names?.[0] ?? "none"));
      await options.cardHold?.();
      engineCards.push(RENEW_CARD);
      library.renewals.card = (library.renewals.card ?? 0) + 1;
      return { status: "success", route: "success", outputs: { success: true } };
    } } }
  ));
    automationStudioAnswerFirstAttemptPorts(service).sleep = async () => undefined;
    // A run reads its domain's bundle hooks only for the domain the service's IO is bound to (`trial-ports/environment.ts`), so a lane that
    // tests a hook binds the domain, with no output of its own: the lane's nodes answer for themselves.
    if (options.activityControlReader) service.bindIoRuntime(new IoRegistry(), "library");
    return service;
  };
  let service = makeService();
  const made = () => createFluxNodeService({ service, domainId: "library", hosts: options.hosts, heldRunAllowanceMs: options.heldRunAllowanceMs, runtimes: options.runtimes, environmentScope: options.environmentScope, projectAccess: options.projectAccess, ...(options.forgetRuns ? { runStore: createMemoryFluxNodeRunStore() } : {}), modelCaller: modelCaller(), startLocationOf: () => undefined, personWaitMs: options.personWaitMs ?? 60_000 });
  fluxNodes = made();
  cleanups.push(async () => {
    await service.close();
    await rm(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 25 });
  });
  let nodes = fluxNodes;

  /** Starts a run with this script and these judge replies, answers what it asks with `answers`, and reads it to its end. */
  type RunGiven = Script & { judge?: readonly unknown[]; answers?: (event: FluxNodeRunEvent) => FluxNodeEventAnswer | undefined; onStarted?: (state: FluxNodeRunStateBody) => void | Promise<void>; /** Who starts and reads the run; absent, the owner. */ caller?: FluxNodeCaller };
  /**
   * Starts a run with this script and these judge replies and returns at once, the run still going: `finish` reads it to its end
   * (answering what it asks with `answers`), as `run` does. A test that must act on a live run (stop it, hold it, read what its
   * stores hold mid-run) begins it; one that wants the ended run runs it.
   */
  const begin = async (body: unknown, given: RunGiven = {}) => {
    const caller = given.caller ?? OWNER;
    const parsed = parseFluxNodeRunRequest(body);
    if (!parsed.ok) throw new Error(`a bad request in the test: ${JSON.stringify(parsed.issues)}`);
    Object.assign(current, { script: declaredScript(given), judge: [...(given.judge ?? [])], decided: 0, declarationUsd: given.declarationUsd });
    const firstRequest = requests.length;
    const started = await nodes.start(caller, parsed.value as FluxNodeRunRequest);
    if (!started.ok) throw new Error(`start refused: ${JSON.stringify(started.refusal)}`);
    current.runId = started.value.runId;
    const guard = setTimeout(() => void nodes.stop(OWNER, started.value.runId, {}), RUN_GUARD_MS);
    await given.onStarted?.(started.value);
    const finishRun = async () => {
      const events = await readToEnd(nodes, started.value.runId, given.answers, caller);
      clearTimeout(guard);
      const state = await nodes.get(caller, started.value.runId);
      if (!state.ok || !state.value.result) throw new Error("the run has no result after its ended event");
      const asked = requests.slice(firstRequest);
      return {
        started: started.value, events, state: state.value, result: state.value.result as FluxNodeRunResult, asked,
        decisions: asked.filter((request) => request.taskKind === "evidence_tool_decision" && request.metadata?.source !== "instructionAuthority"),
        judgeCalls: asked.filter((request) => request.taskKind === "loop_verification")
      };
    };
    let finished: ReturnType<typeof finishRun> | undefined;
    return { started: started.value, runId: started.value.runId, caller, finish: () => (finished ??= finishRun()) };
  };

  /** Starts a run with this script and these judge replies, answers what it asks with `answers`, and reads it to its end. */
  const run = async (body: unknown, given: RunGiven = {}) => await (await begin(body, given)).finish();

  /**
   * Sets the script and judge replies for the runs that follow, for a caller that starts runs itself (the SDK over HTTP) and
   * not through `run`. What the model and the judge were asked since then is read from the returned handle.
   */
  const arm = (given: Script & { judge?: readonly unknown[] } = {}) => {
    Object.assign(current, { script: declaredScript(given), judge: [...(given.judge ?? [])], decided: 0, runId: undefined, declarationUsd: given.declarationUsd });
    const from = requests.length;
    return {
      /** Every model request since arming, whatever its kind. */
      asked: () => requests.slice(from),
      decisions: () => requests.slice(from).filter((request) => request.taskKind === "evidence_tool_decision" && request.metadata?.source !== "instructionAuthority"),
      judgeCalls: () => requests.slice(from).filter((request) => request.taskKind === "loop_verification")
    };
  };

  /** A FluxNode service made again over the same Core, as a server restarted makes it: nothing held in memory, the registry read back from the Flows. */
  const restart = (): FluxNodeService => {
    nodes = made();
    fluxNodes = nodes;
    return nodes;
  };

  /** Closes Core and reopens its persisted project on the same isolated directory; the fake site keeps its state. */
  const restartCore = async (): Promise<FluxNodeService> => {
    await service.close();
    service = makeService();
    return restart();
  };

  return { get service() { return service; }, dataDir, get fluxNodes() { return nodes; }, library, requests, engineFinds, engineLabels, engineCards, engineSeen, engine, run, begin, arm, restart, restartCore, served: priced?.served ?? [], priced: priced?.priced ?? [], payers };
}

/** Stops the run `runId` names, or every run still going where none is named: the program stopping what has no more to try. */
async function stopRunning(nodes: FluxNodeService, runId: string | undefined): Promise<void> {
  if (runId !== undefined) {
    await nodes.stop(OWNER, runId, {});
    return;
  }
  const listed = await nodes.list(OWNER, { limit: 20 });
  if (!listed.ok) throw new Error(`list refused: ${JSON.stringify(listed.refusal)}`);
  for (const going of listed.value.runs.filter((each) => each.state === "running")) await nodes.stop(OWNER, going.runId, {});
}

/** Every event of a run up to `ended`, answering each that waits as `answers` says. */
async function readToEnd(nodes: FluxNodeService, runId: string, answers: ((event: FluxNodeRunEvent) => FluxNodeEventAnswer | undefined) | undefined, caller: FluxNodeCaller = OWNER): Promise<FluxNodeRunEvent[]> {
  const stream = await nodes.events(caller, runId, 0, new AbortController().signal);
  if (!stream.ok) throw new Error(`events refused: ${JSON.stringify(stream.refusal)}`);
  const events: FluxNodeRunEvent[] = [];
  for await (const event of stream.value) {
    events.push(event);
    const answer = answers?.(event);
    if (answer) {
      const taken = await nodes.answer(caller, runId, answer);
      if (!taken.ok) throw new Error(`answer refused: ${JSON.stringify(taken.refusal)}`);
    }
  }
  return events;
}

/** "Find loans" by hand: the rows its title finds, a step written and not run, or nothing for the fake to answer. */
function foundByHand(library: FakeLibrary, value: JsonObject): AutomationStudioLlmEvidenceToolExecutionResult | undefined {
  if (value.replay === "verify" || value.replay === "reset") return undefined;
  const parameters = (value.parameters ?? {}) as JsonObject;
  const ran = { node: FIND_LOANS, parameters, consequences: [] };
  const draft = { actionId: FIND_LOANS, input: value, ranWith: ran, replay: LOCATION, proposes: true, effect: "observe" as const };
  if (value.write === true) return { kind: "llm_evidence_tool_execution", evidence: { ok: true, written: true }, effectApplied: false, resultCode: "core.run_node.written", draft: { ...draft, written: true } };
  const rows = loansWith(library, parameters.title);
  return {
    kind: "llm_evidence_tool_execution", evidence: { read: { extracted: rows }, page: { heading: "Your account" } }, effectApplied: true, outputs: { records: rows }, draft,
    ...(value.replay === "step" ? { resultCode: "core.replay.replayed" } : {})
  };
}

/** A FluxNode that finds the loans with a title, typed both ways, with a check of its own. */
export function findLoansSpec(over: Partial<FluxNodeSpecInput> = {}): FluxNodeSpecInput {
  return {
    name: "library.find-loans", runtime: "library", goal: "List my loans whose title has {title} in it.", start: "library://account",
    inputs: { type: "object", properties: { title: { type: "string" } }, required: ["title"] },
    outputs: { type: "object", properties: { loans: { type: "array", minItems: 1, items: { type: "object", properties: { title: { type: "string" }, due: { type: "string", format: "date" } }, required: ["title", "due"], additionalProperties: false } } }, required: ["loans"], additionalProperties: false },
    scope: { acts: [] }, hasCheck: true,
    ...over
  };
}
