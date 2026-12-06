// A FluxNode run's result, read from the Answer First attempt that was the run (fluxnode-plan N3-N7),
// in the contracts' terms (`fluxNodeRunResultSchema`). Nothing here is the model's: the outputs are
// what the check bridge passed, else what the stored rows and acts make; the verdict is what the
// attempt says confirmed it.
//
// **Endings.** `achieved`, `budget_out` and `waiting_for_person` are the attempt's own. A result the
// caller took unchecked (judge `off` and no check: `confirmedBy: "none"`) is `achieved`, labelled
// `unverified`, whether the attempt stores it as today's `stopped_by_person` or as `achieved`, as a
// later lane will. Every other ending is a Stop: `stopped`, with what the attempt did, what it spent and what had confirmed
// it, if anything had. A person's Stop, pressed on the run or said as they answered one of its checks, leaves a handle to
// carry it on; a program's leaves none. A run whose attempt, being carried on, never opened again
// (`unopened`: stopped, or sent to set something up, first) is that attempt as it stood. A run that failed (its offline engine could
// not run on its recordings, `./offline/engine-failed.ts`, or Core could not carry it out) is `failed`, with its
// `endingCode` and `endingCause` and nothing to carry on, and carries what the attempt spent and its id.
//
// **Core closing under a run** (`FluxNodeRun.interrupt`) is no Stop: a run it ended before its attempt had an ending of its
// own (stopped before it opened, or a carry-on that never opened again) waits for a person with its handle, in the words a
// run Core restarted under waits with, as one whose attempt answered `interrupted` does. A person's Stop said as they
// answered a check stays a Stop.
//
// **A wait for a client** (the attempt's `client_not_connected`, `../answer-first/client-wait/`) says which one to connect
// in its environment's own words and carries `waitingReason: "client"`; every other wait of an attempt is for a person.
//
// **What confirmed it** (`verdict.by`): the judge, where the attempt says so; where the attempt says
// its caller's check, whichever part of the bridge passed it, the developer's check or, with no check
// declared, the type. A run that ended before anything passed, after a "no" from the type or the
// check, is `refuted` with that reason; otherwise it is `unverified`.

import type { AutomationStudioTaskAttemptWaitReason } from "@fluxiq/contracts/automation";
import { validateJsonValue, type DataLineage, type FluxNodeRunEndingCode, type FluxNodeRunResult, type FluxNodeRunStatus, type FluxNodeSpec, type FluxNodeVerdict } from "@fluxiq/contracts/fluxnode";
import type { JsonObject } from "../../../../core/index.ts";
import type { AutomationStudioGenerateFlowBootstrapAdaptationAnswered } from "../flow-bootstrap-commands/index.ts";
import { fluxNodePathOfAttempt } from "./attempt-path.ts";
import { FLUXNODE_SUMMARY_ROWS, type FluxNodeCheckBridge } from "./events/index.ts";
import type { FluxNodeRun } from "./fluxnode-run.ts";
import { fluxNodeInferredType, fluxNodeShapedOutputs, fluxNodeStoredRows, type FluxNodeShapedOutputs } from "./outputs/index.ts";
import { FLUXNODE_PARKED } from "./run-control/index.ts";
import { FLUXNODE_INTERRUPTED } from "./run-store/index.ts";

const WAITING: Readonly<Record<AutomationStudioTaskAttemptWaitReason, string>> = Object.freeze({
  permission: "It needs your OK before it does something that cannot be taken back.",
  person_only_check: "It reached something only you can do, such as a sign-in or a check. Finish it there, then carry on.",
  stuck_in_a_loop: "It kept getting stuck, so it stopped spending to ask you whether to keep going.",
  model_key_locked: "Model access was unavailable. Check the model settings in FluxIQ, then carry on.",
  client_not_connected: "Connect the client this runs in, then carry this on.",
  interrupted: FLUXNODE_INTERRUPTED
});
/** What the result reads of an attempt's answer: the attempt, the result it stored, and what confirmed it. */
type FluxNodeAnswered = Pick<AutomationStudioGenerateFlowBootstrapAdaptationAnswered, "attempt" | "result" | "confirmedBy">;

const ID = /^[A-Za-z0-9._:-]{1,128}$/u;
const NO_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu;
const MOST_WORDS = 4000;

export type FluxNodeResultInput = {
  run: FluxNodeRun;
  spec: Pick<FluxNodeSpec, "outputs">;
  inputs: JsonObject;
  /** The attempt's answer; absent where none came back (stopped before it started, or it threw). A run that failed after its answer was stored reads the attempt it kept. */
  answered: FluxNodeAnswered | undefined;
  /** The run failed (`./offline/engine-failed.ts`, or Core could not carry it out): it ends `failed` under this code and cause, with nothing to carry on, whatever the attempt ended with. */
  failed?: { code: FluxNodeRunEndingCode; cause: string } | undefined;
  bridge: FluxNodeCheckBridge | undefined;
  /** The service, whose run datasets hold the rows. */
  owner: object;
  resumeHandle: string;
  endedAt: number;
  /** The run was carrying on an attempt that never opened again: `answered` is that attempt as it stood, and the run ends stopped, or waiting for what must be set up. */
  unopened?: boolean | undefined;
  /** What a person must set up before the attempt can start or go on (`../answer-first/setup/`): the run waits for them, in these words. */
  setup?: { say: string } | undefined;
  /** What a person must connect, in the environment's own words, where the attempt waits for a client (`../answer-first/client-wait/`). */
  connect?: string | undefined;
  /** The run's host took its place back while a person held it (t1131 H-3): it waits to be resumed, and says so. */
  parked?: boolean | undefined;
};

export async function fluxNodeResultOf(input: FluxNodeResultInput): Promise<FluxNodeRunResult> {
  const { run, answered } = input;
  const attempt = answered?.attempt;
  const setup = setupWords(input.setup);
  const ending = input.failed ? "failed" : setup ? "waiting_for_person" : input.unopened ? "stopped" : statusOf(answered);
  // Core closed under it before it had an ending of its own (header).
  const closedUnder = ending === "stopped" && run.interruptedByClose && attempt?.status !== "stopped_by_person";
  const status: FluxNodeRunStatus = closedUnder ? "waiting_for_person" : ending;
  const { outputs, lineage } = await outputsOf(input, status);
  const result: FluxNodeRunResult = {
    runId: run.runId, name: run.target.name, specHash: run.target.specHash, flowId: run.target.flowId, flowPath: run.target.flowPath, status,
    ...(outputs === undefined ? {} : { outputs }),
    ...(outputs !== undefined && input.spec.outputs === undefined ? { outputsType: fluxNodeInferredType(outputs) } : {}),
    verdict: verdictOf(status, answered, input.bridge),
    path: attempt ? fluxNodePathOfAttempt(attempt.path) : "explored",
    cost: attempt ? { calls: attempt.spend.calls, tokens: attempt.spend.inputTokens + attempt.spend.outputTokens, usd: attempt.spend.usd } : { calls: 0, tokens: 0, usd: 0 },
    timings: { startedAt: run.startedAt, endedAt: Math.max(run.startedAt, input.endedAt), durationMs: Math.max(0, input.endedAt - run.startedAt) },
    // A person's own Stop can be carried on from where it stopped (t1114 I-2); the program's and Core's cannot. A Stop no
    // caller asked of the run is a person's, given where they answered a check or held the run.
    ...(status === "budget_out" || status === "waiting_for_person" || (status === "stopped" && (run.stoppedByPerson || (attempt?.status === "stopped_by_person" && (!run.stopRequested || run.interruptedByClose)))) ? { resumeHandle: input.resumeHandle } : {}),
    ...(input.failed ? { endingCode: input.failed.code, endingCause: failureWords(input.failed.cause) } : {}),
    ...(setup ? { waitingFor: setup, waitingReason: "setup" as const } : status === "waiting_for_person" ? closedUnder ? { waitingFor: FLUXNODE_INTERRUPTED, waitingReason: "person" as const } : input.parked ? { waitingFor: FLUXNODE_PARKED, waitingReason: "person" as const } : waitOf(attempt?.status === "waiting_for_person" ? attempt.waitingFor : "person_only_check", input.connect) : {}),
    projectId: run.target.projectId,
    ...(attempt && ID.test(attempt.attemptId) ? { attemptId: attempt.attemptId } : {}),
    ...(lineage.length ? { lineage } : {}),
    ...datasetsOf(answered),
    ...(run.carried.correlationId === undefined ? {} : { correlationId: run.carried.correlationId }),
    ...(run.overridesDigest === undefined ? {} : { overridesDigest: run.overridesDigest }),
    ...(run.settings === undefined ? {} : { settings: structuredClone(run.settings) })
  };
  return result;
}

/** What an attempt that waits asks of a person, and whether it is for them or for a client they connect. */
function waitOf(waitingFor: AutomationStudioTaskAttemptWaitReason, connect: string | undefined): Pick<FluxNodeRunResult, "waitingFor" | "waitingReason"> {
  if (waitingFor !== "client_not_connected") return { waitingFor: WAITING[waitingFor], waitingReason: "person" };
  return { waitingFor: [...(connect ?? "").replace(NO_CONTROL, " ").trim()].slice(0, MOST_WORDS).join("") || WAITING.client_not_connected, waitingReason: "client" };
}

/** A setup step's words as a person reads them: no control characters, at most the contract's length; nothing when it says nothing. */
function setupWords(setup: { say: string } | undefined): string | undefined {
  if (!setup) return undefined;
  const words = [...setup.say.replace(NO_CONTROL, " ").trim()].slice(0, MOST_WORDS).join("");
  return words || "Something needs setting up before this run can start. Check the model configuration.";
}

/** A failure's cause as a person reads it: no control characters, at most the contract's length. */
function failureWords(cause: string): string {
  return [...cause.replace(NO_CONTROL, " ").trim()].slice(0, MOST_WORDS).join("") || "The run failed.";
}

function statusOf(answered: FluxNodeAnswered | undefined): FluxNodeRunStatus {
  const attempt = answered?.attempt;
  if (!attempt) return "stopped";
  if (attempt.status === "achieved" || answered.confirmedBy === "none") return "achieved";
  if (attempt.status === "budget_out" || attempt.status === "waiting_for_person") return attempt.status;
  return "stopped";
}

function verdictOf(status: FluxNodeRunStatus, answered: FluxNodeAnswered | undefined, bridge: FluxNodeCheckBridge | undefined): FluxNodeVerdict {
  if (status === "achieved" || status === "stopped") {
    if (answered?.confirmedBy === "judge") return { label: "confirmed", by: "judge" };
    if (answered?.confirmedBy === "check") return { label: "confirmed", by: bridge?.passed()?.by ?? "check" };
    if (status === "achieved") return { label: "unverified" };
  }
  const refused = bridge?.refused();
  return refused ? { label: "refuted", by: refused.by, reason: refused.reason } : { label: "unverified" };
}

/** What passed the bridge, for a run it confirmed; else what the stored rows and acts make, and on a run that did not achieve, only when they fit the declared type. */
async function outputsOf(input: FluxNodeResultInput, status: FluxNodeRunStatus): Promise<FluxNodeShapedOutputs> {
  const { answered, run } = input;
  const storedId = answered?.result?.rows?.datasetId;
  const passed = (status === "achieved" || status === "stopped") && answered?.confirmedBy === "check" ? input.bridge?.passed() : undefined;
  if (passed) return { ...(passed.outputs === undefined ? {} : { outputs: passed.outputs }), lineage: storedId ? passed.lineage.map((entry) => named(entry, storedId)) : passed.lineage };
  const shown = answered?.result?.rows;
  const rows = shown ? await fluxNodeStoredRows(input.owner, run.target.projectId, shown) : undefined;
  const answerText = answered?.result?.answerText?.text;
  const proseAnswer = answered?.result?.kind === "plain_answer";
  const shaped = fluxNodeShapedOutputs(input.spec.outputs, {
    runId: run.runId,
    flowId: run.target.flowId,
    rows,
    acts: answered?.result?.acts ?? [],
    ...(answerText !== undefined ? { answerText } : {}),
    ...(proseAnswer ? { proseAnswer: true } : {}),
    inputs: input.inputs
  });
  const fits = input.spec.outputs === undefined || (shaped.outputs !== undefined && validateJsonValue(input.spec.outputs, shaped.outputs).length === 0);
  return fits ? shaped : { lineage: [] };
}

/** Lineage made from a summary's rows, naming the dataset the result says stores them. */
function named(entry: DataLineage, datasetId: string): DataLineage {
  if (entry.source.kind !== "read" || entry.stepId !== `read.${FLUXNODE_SUMMARY_ROWS}`) return entry;
  const index = entry.source.readId.slice(FLUXNODE_SUMMARY_ROWS.length + 1);
  const stepId = `read.${datasetId}`;
  const readId = `${datasetId}.${index}`;
  return ID.test(stepId) && ID.test(readId) ? { ...entry, stepId, source: { kind: "read", readId } } : entry;
}

function datasetsOf(answered: FluxNodeAnswered | undefined): Pick<FluxNodeRunResult, "datasets"> {
  const rows = answered?.result?.rows;
  if (!rows || !ID.test(rows.datasetId) || !ID.test(rows.runId)) return {};
  return { datasets: [{ datasetId: rows.datasetId, runId: rows.runId, rowCount: rows.totalRows }] };
}
