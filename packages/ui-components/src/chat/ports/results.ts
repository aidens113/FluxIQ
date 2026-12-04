// A task's answer, for a client that can carry it: one attempt, what it found, and
// what it left saved. Absent: the chat shows no answer turn, and tells a run as it
// always has.
//
// **The records are `@fluxiq/contracts/automation`'s, restated.** This package does
// not depend on `@fluxiq/contracts`: tsc would pass through the workspace paths, and
// its build, which has none, would fail. So they are restated here, and
// `tests/results.test.ts` fails `pnpm check` if one parts from the contract. Keep
// the words where the contract says them (`packages/contracts/src/task-attempts/`).
//
// **Unlike the rest of the transport, these come back checked.** A client's adapter
// runs Core's answer through the contract's parser before it answers, because the
// chat has no reader of its own for these. A record that fails is a failed read
// (`ChatResult`, `ok: false`), never a guess. Requests never throw through a port.

import type { SecretInputNeeded } from "../../secret-inputs/index.ts";
import type { ChatResult } from "./result.ts";

/** A JSON value, as a row holds it. */
export type ChatJsonValue = string | number | boolean | null | ChatJsonObject | ChatJsonValue[];

export type ChatJsonObject = { [key: string]: ChatJsonValue };

/** `AutomationStudioAttemptAct`: one lasting act, in a person's words. */
export type ChatAttemptAct = {
  id: string;
  what: string;
  where: string;
  classes: Array<"move_money" | "delete" | "send_or_publish" | "modify_existing" | "create_new">;
  state: "landed" | "may_have_landed" | "undone" | "not_done";
  rowIdentity?: string;
  undo?: { how: string };
};

/** One pattern of loop caught, at each step of the ladder. */
export type ChatAttemptLoopCount = { steered: number; refused: number; changeApproach: number; askPerson: number };

/** `AutomationStudioTaskAttemptFields`: what every attempt holds, whatever its status. */
export type ChatTaskAttemptFields = {
  taskId: string;
  attemptId: string;
  ordinal: number;
  projectId: string;
  flowId?: string;
  runId?: string;
  path: "explore" | "run_flow" | "run_flow_then_repair" | "run_flow_then_explore";
  spend: { calls: number; inputTokens: number; outputTokens: number; usd: number; ms: number };
  budget: { usd: number };
  liveSteps: number;
  simulation?: { verdict: "passed" | "failed" | "inconclusive" | "not_run"; flags: number };
  loopsCaught: Record<"exact_repeat" | "near_repeat" | "cycle" | "no_progress" | "same_fix" | "same_act", ChatAttemptLoopCount>;
  /** The caller that drove this attempt from code turned checking off; its result stands unverified. Absent on every attempt a person started. */
  checkingOff?: true;
  /** Lasting acts not tied to a row, a measure for testing: no card shows it. Absent reads as zero. */
  actsWithNoRow?: number;
  /** What a later attempt began from: the saved steps it found, by their digest, and what it did with them. A measure for proof: no card shows it. Absent where it found none. */
  startedFrom?: { route: "use" | "repair"; attemptId: string; stepsDigest: string };
  startedAtMs: number;
  endedAtMs?: number;
};

/**
 * `AutomationStudioTaskAttempt`: one try at a task. `status` has no `failed`, on
 * purpose: a task ends only with its result, its budget gone, or a person stopping
 * it. So the chat has no failed ending to draw, only `budget_out`. A wait always says
 * what it waits for: `permission`, `person_only_check`, `stuck_in_a_loop` when
 * fresh approaches looped too and it stopped spending to ask, `model_key_locked`
 * on historical records, `client_not_connected` when no client for its environment
 * is connected, or `interrupted` when its Core restarted while it was working.
 */
export type ChatTaskAttempt = ChatTaskAttemptFields & (
  | { status: "working" | "achieved" | "budget_out" | "stopped_by_person" }
  | { status: "waiting_for_person"; waitingFor: "permission" | "person_only_check" | "stuck_in_a_loop" | "model_key_locked" | "client_not_connected" | "interrupted" }
);

/** `AutomationStudioTaskResultRows`: rows real reads stored, by the run and dataset that hold them. */
export type ChatTaskResultRows = {
  runId: string;
  datasetId: string;
  totalRows: number;
  truncated: boolean;
  columns: Array<{ id: string; label: string }>;
  previewRows: ChatJsonObject[];
  /** The latest read of this list held fewer rows than an earlier one, and how many that was. Absent while it has not. */
  fewerThanEarlier?: { earlierRows: number };
};

/**
 * `AutomationStudioTaskResult`: what an attempt found, whichever way it ended.
 * `label` is said honestly in three states: `confirmed` a tick, `unverified` no tick
 * and a request to look, `refuted` a failed check. `answerText` is the model's words,
 * and is told as theirs.
 */
export type ChatTaskResult = {
  attemptId: string;
  kind: "rows" | "done_on_site" | "plain_answer" | "partial";
  label: "confirmed" | "refuted" | "unverified";
  timesChecked: number;
  source: "flow" | "exploration" | "both";
  rows?: ChatTaskResultRows;
  acts: ChatAttemptAct[];
  answerText?: { text: string; author: "model" };
  checkedWhat?: string;
  missingWhat?: string;
  skippedAsDone?: number;
  from?: Array<{ site: string; pages: string }>;
};

/** `AutomationStudioSavedState`: the chip. `ready` is never unproven, so the chip can only claim what is true. `leftOut` names steps that did something lasting and are not in the saved Flow; the line says so. `repaired`: the saved steps ran this time and the step that stopped them was repaired. */
export type ChatSavedState =
  | { state: "ready"; trust: "provisional" | "established"; flowId: string; savedAtMs: number; lastWorkedAtMs: number; stepsDigest?: string; leftOut?: string[] }
  | { state: "partly_works"; trust: "unproven" | "provisional"; flowId: string; savedAtMs: number; simulation?: "passed" | "failed" | "inconclusive" | "not_run"; repaired?: true; stepsDigest?: string; leftOut?: string[] }
  | { state: "notes_only"; trust: "unproven"; savedAtMs: number; why?: "still_waiting" | "not_assembled" | "not_saved"; earlierKept?: true }
  | { state: "needs_you"; trust: "unproven" | "provisional" | "established"; flowId?: string; savedAtMs: number };

/**
 * A run that finished with rows and was never judged: not a contract status, and never
 * `achieved` (the contract refuses an `achieved` attempt whose result is not confirmed). A
 * client with no attempt records of its own, reading a run's dataset, tells its runs this
 * way; the answer turn shows them as found and not confirmed, with no tick. Core's attempts
 * never carry it.
 */
export type ChatFinishedRunAttempt = ChatTaskAttemptFields & { status: "finished_unchecked" };

/**
 * A FluxNode run that failed (`FluxNodeRunResult` status `failed`): not a contract status either, and never a stop. A
 * task attempt ends only with its result or its budget gone, but a FluxNode run can fail for a cause it names, and the
 * answer turn says so and why (`ChatTaskOutcome.failure`).
 */
export type ChatFailedRunAttempt = ChatTaskAttemptFields & { status: "failed" };

/**
 * Where an attempt's steps came from: the task's memory of it (`taskMemory.provenance`).
 * `from` is `saved` for a step the attempt started with and `worked_out` for one new or
 * changed in it; `ran` says it was reached. Absent on an outcome: nothing is marked.
 */
export type ChatAttemptProvenance = {
  route: string;
  startedFrom: string;
  steps: { position: number; label: string; from: "saved" | "worked_out"; ran: boolean }[];
};

/** An attempt and what goes with it. */
export type ChatTaskOutcome = {
  attempt: ChatTaskAttempt | ChatFinishedRunAttempt | ChatFailedRunAttempt;
  /** Absent until there is one. A budget-out attempt with something to show has one. */
  result?: ChatTaskResult;
  saved?: ChatSavedState;
  /** The earlier attempt this one is told against ("This time 18s and $0.00. First time 3m 14s and $1.12."). Absent on a first attempt. */
  comparedTo?: ChatTaskAttempt;
  /**
   * This one outcome carries no real spend: a run a client read from a dataset, beside attempts
   * whose spend is real. Its `spend` is zeros and nothing is said of its cost. Not part of the contract's records.
   */
  spendUnknown?: true;
  /** Where its steps came from, when the attempt's record says. */
  provenance?: ChatAttemptProvenance;
  /**
   * A FluxNode run's resume handle, on a run that can be carried on: what Carry on starts a run from
   * (`ChatTransport.fluxNodes`). Not part of the contract's records, and never shown.
   */
  resumeHandle?: string;
  /**
   * The inputs a FluxNode run needs given again to be carried on, because Core restarted and never keeps a secret: asked
   * for on the answer, and sent with Carry on (`ChatAddBudgetQuery.secretInputs`). Not part of the contract's records.
   */
  secretInputsNeeded?: readonly SecretInputNeeded[];
  /** What the offline engine did in a FluxNode run: shown on the answer. Not part of the contract's records. */
  offline?: { ran: boolean; verdict?: string; passed: number; failed: number; notCovered: number; note?: string };
  /** What a FluxNode run waits for (setup, the person, a client), in Core's words, shown in place of the standard line. Not part of the contract's records. */
  waitingWords?: string;
  /** Why a FluxNode run waits, where Core says (`FluxNodeRunResultView.waitingReason`). Not part of the contract's records. */
  waitingReason?: "person" | "setup" | "client";
  /** Why a failed FluxNode run failed: its ending code and its cause in plain words. Present exactly when the attempt is `failed`. Not part of the contract's records. */
  failure?: { code: string; cause: string };
};

/** Which outcomes a thread holds. */
export type ChatResultsThreadQuery = { projectId: string; conversationId: string };

/** One attempt, by its id. */
export type ChatResultsAttemptQuery = { projectId: string; attemptId: string };

/** The rows of one run's dataset, as a file. The formats of `AUTOMATION_STUDIO_RUN_DATASET_EXPORT_FORMATS`. */
export type ChatRowsExportQuery = { projectId: string; runId: string; datasetId: string; format: "csv" | "json" };

/** A task to try again, because a person pressed Run again: choosing it is what lets a saved Flow run (plan, D10). */
export type ChatRunAgainQuery = { projectId: string; taskId: string };

/**
 * More budget for an attempt that ran out, in dollars, above zero. For an attempt its Core's restart
 * cut off (`waitingFor: "interrupted"`), or one that waits, it is zero: nothing ran out, and it carries on as it was.
 * `secretInputs`: the inputs the outcome's `secretInputsNeeded` names, by name, as the person typed them. A port passes
 * them on to Core with the carry on and keeps, logs or stores none of it.
 */
export type ChatAddBudgetQuery = { projectId: string; attemptId: string; addUsd: number; secretInputs?: Record<string, unknown> };

/** How a host saves a file for a person. A client's adapter supplies it; the chat never touches a file itself. */
export type ChatDownload = (fileName: string, contentType: string, body: string) => void;

/**
 * Reads an attempt's answer, exports its rows, and tries the task again.
 * `ChatResult`'s `unsupported` says a client cannot carry one of these.
 */
export type ChatResultsPort = {
  /**
   * `false`: this port's records carry no real spend (a client reading a run's
   * dataset before Core writes attempt records fills `spend` with zeros). The
   * answer turn then says nothing of cost or model calls, rather than "$0.00".
   * Absent: the spend is real. Not part of the contract's records.
   */
  readonly reportsSpend?: false;
  /** Every outcome in a thread, oldest first. None yet is an empty list, not a failure. */
  readThread(query: ChatResultsThreadQuery): Promise<ChatResult<{ outcomes: readonly ChatTaskOutcome[] }>>;
  /** One attempt's outcome. An attempt it cannot find is a failed read. */
  readAttempt(query: ChatResultsAttemptQuery): Promise<ChatResult<ChatTaskOutcome>>;
  /** Reads every row, encodes them, and hands the file to the host's download. Answers once it has done so. */
  exportRows(query: ChatRowsExportQuery): Promise<ChatResult<{ fileName: string }>>;
  /** Starts a new attempt at the task and answers which. */
  runAgain(query: ChatRunAgainQuery): Promise<ChatResult<{ attemptId: string }>>;
  /**
   * The budget-out action (plan, D8): raises the attempt's budget and carries it on
   * from where it stopped. The same attempt goes on, keeping its result and its acts,
   * so `attemptId` is the one asked about. An attempt that has not run out is a failed
   * request. Absent: the chat offers no such action.
   */
  addBudgetAndCarryOn?(query: ChatAddBudgetQuery): Promise<ChatResult<{ attemptId: string; budgetUsd: number }>>;
};
