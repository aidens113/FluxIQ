// Running a repeat of the draft the way the Flow runs it: once per row (t252).
//
// **The defect this closes.** The build's test sent each step once, in draft
// order, and a repeat span was sent once on the row the build explored and
// excused as a step the Flow does not always run (`../../flow-draft/routing.ts`).
// So nothing ever ran the loop the stored Flow holds: live run
// `run-murwcaj0-40e56557` pressed one row's Confirm while exploring, a row its
// own listing excluded, the test resent that one press, found it gone, and the
// judge read a Flow that "confirms only" that row.
//
// **What a span is run as.** The rule the assembler uses decides which loop it
// is (`../../flow-bootstrap/authoring/draft-routing.ts`): a span over a step
// whose node declares an array output walks that step's rows; one over a step
// that declares none repeats while that check succeeds.
//
//   list   -- the rows are the list step's output values *in this test*
//             (`outputs[<its array port>]` on its answer). Each member is sent
//             once per row, in order: with the row under `item` when its node
//             declares an `item` input (the assembler wires the row to exactly
//             those), and with its state bindings resolved against
//             `{item: row}` by the executor's own resolver
//             (`resolveAutomationNodeParameterValues`), so an input takes its
//             test value and a row field the pass's row. A repeat with
//             `most` takes only the first that many rows, as the For Each's
//             `stopAfter` does (F5).
//   while  -- the check has just been asked, on its own line, and held. While
//             it replays, the body runs once and the check is asked again.
//             No count of passes ends it (t1131; it was 100): passes in a row
//             that made no progress while the check still held fail the span's
//             last member, exactly as a do-while's do. A check whose own ask did
//             not hold runs the span zero times in the Flow, so no loop is
//             planned on it; the walker excuses that check (`./replay-draft.ts`).
//
// **A do-while (read-list design S2, 4.2(e))** -- a span whose first step
// repeats `while` its last step succeeds (`../../flow-draft/routing.ts`) -- is
// planned from the routing alone: it needs no listing and no node. Its members
// run pass by pass, as the Repeat node runs them in the Flow. After a pass, the
// last member answering `core.replay.ended` (`./replay.ts`) is that pass
// passing and the loop ending, as the next page's `ended` route leaves the
// Flow's loop; `replayed` runs another pass; anything else is that member's
// pass failing, as a list's pass fails, and the loop goes no further, since
// the Flow stops there. Only an author's `most` bounds it, and reaching it ends
// the loop: not a failure, unlike a list's bound, because the Repeat node leaves
// on `done` and the Flow carries on. With no `most` there is no count at all
// (t1131; it took the Repeat node's old default of 50): what a pass's progress
// is is the engine's own rule, kept by its own tracker
// (`engine/automation/progress/`): a row no earlier pass of the span stored, or
// a state digest the loop has not been in. Once
// `AUTOMATION_STUDIO_REPEAT_NO_PROGRESS_LIMIT` passes in a row made none the
// last member's pass fails `core.replay.no_progress` and the loop goes no
// further, as the Flow's Repeat would (`engine/automation/repeat-progress/`,
// whose tolerance this is), and the build repairs it. A pass with neither a row
// nor a digest is no progress: a loop the test cannot see move is ended, never
// left to spin. Under an author's `most` a pass no state was seen in is not
// counted, since that number ends the loop, for as many of them as
// `AUTOMATION_STUDIO_MAX_UNSEEN_PASSES`.
// `ended` from any other member, or outside a do-while, reads as `failed`,
// and ends the loop too: the list that member moves has no more pages, so a
// later pass would only send it again to hear the same (t688, live run
// `run-mvblov2i-abb7d82e`: a next page repeated over a read's 8 rows answered
// "no next page" on pass 2 and was sent 6 times more, in each of three tests).
// A do-while that a run cuts short of its last step -- a rerun's put-back does
// again only the steps before the rerun one -- is not run as a loop: nothing in
// it could end the loop, and the same run sent its read 50 times, the Repeat's
// whole bound, before rerunning the next page that would have ended it.
// A last member the test only checks never moves on, so the span runs once.
//
// **When the test knows no rows, nothing changes.** A list step that was only
// checked or did not replay, a host that sends no `outputs`, rows that are not
// records, or a caller that cannot describe the nodes: a repeat over a list or
// a check is not planned here and the walker sends it once, excused, exactly
// as before t252.
//
// **What a member's outcome says.** Every pass's status, and the status of its
// first pass that did not pass, else `replayed`. A pass answering
// `remembered`, `present` or `verified` passes: the row the build already did,
// or a lasting act checked. A member's mode is the same on every pass
// (`automationStudioFlowDraftStepReplayMode`): a lasting act is a check per
// row, never a press. A member of a span that ran has `passes`, and the verdict
// no longer excuses it as a step the Flow does not always run
// (`../../flow-draft/dry-run.ts`). One that did not pass after a lasting act
// was only checked is excused for that, and says so (`excused: "withheld"`,
// `../../flow-draft/excused.ts`).
//
// **Each pass's call says which pass and row it is (t195 w43).** Live run
// `run-musp474o-e0ed7432` ran a repeated Confirm once per kept row, and no
// step folder said which row a pass was on: `call.json` writes the row by
// field names only (`../step-log/field-names.ts`), and only a judged test's
// judge request named the rows (`../../result-verification/build-test/span-rows.ts`).
// Two of its three tests were never judged. So every call of a pass is sent
// inside a step-log pass scope (`../step-log/scope.ts`): its number, the pass
// count of a list, and the label of its row where the list read answered
// `readRows.rows` in this test -- pass n is row n, as the judge reads it --
// screened by the check the judge's are (`screenAutomationStudioLlmEvidence`), so
// a label it withholds is written withheld. Never a row's values.
//
// **An earlier step's output (P5, t270)** resolves against what the steps
// before the span produced in this walk (`./replay-draft.ts`) and what the
// members before it produced on this pass. Each pass starts with none of the
// last pass's, so a stale value from an earlier row is never sent.

import { AutomationStudioLoopProgress } from "../../../../engine/automation/progress/index.ts";
import { AUTOMATION_STUDIO_REPEAT_NO_PROGRESS_LIMIT } from "../../../../engine/automation/repeat-progress/index.ts";
import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import { automationStudioFlowDraftReplayObservation as observeReplay, type AutomationStudioFlowDraftReplayObservation as ReplayObservation } from "./observation.ts";
import type { AuthoringPartOfStep } from "../../../flow-authoring/bootstrap/authoring/index.ts";
import { automationStudioFlowDraftScheduledCandidateCall } from "../../../flow-authoring/draft/scheduled-candidate/index.ts";
import { getAutomationNodeDefinition, resolveAutomationNodeParameterValues, type AutomationStudioNodeDefinition } from "../../../../framework/automation-service/nodes/index.ts";
import { automationStudioProcessingInputs } from "../../../../components/automation/index.ts";
import {
  automationStudioFlowDraftHoldsBinding,
  automationStudioFlowDraftRepeatIsWhile,
  automationStudioFlowDraftStepId,
  automationStudioFlowDraftStepOutputsState,
  type AutomationStudioFlowDraftReplayMode,
  type AutomationStudioFlowDraftReplayOutcome,
  type AutomationStudioFlowDraftReplayPass,
  type AutomationStudioFlowDraftStep
} from "../../../flow-authoring/draft/index.ts";
import type { AUTOMATION_STUDIO_BUILD_TEST_READ_ROWS_KEY } from "../../../result-verification/index.ts";
import type { automationStudioLlmEvidenceParseToolExecutionResult } from "../../evidence-loop-decision.ts";
import { screenAutomationStudioLlmEvidence } from "../../harness/index.ts";
import { automationStudioLlmStepLogScope } from "../../step-log/index.ts";
import { automationStudioRunSecrets } from "../../../run-secrets/index.ts";
import { AUTOMATION_STUDIO_NODE_REPLAY_REACH_KEY, type AutomationStudioFlowDraftReplayForward, type AutomationStudioFlowDraftReplayRowCounts } from "./forward.ts";
import {
  AUTOMATION_STUDIO_NODE_REPLAY_ITEM_KEY,
  AUTOMATION_STUDIO_NODE_REPLAY_RESULT_CODES,
  AUTOMATION_STUDIO_NODE_REPLAY_ROW_CONTROL_NOT_FOUND_REASON,
  AUTOMATION_STUDIO_NODE_REPLAY_ROW_LEFT_BEHIND_REASON,
  AUTOMATION_STUDIO_NODE_REPLAY_ROW_OWN_CONTROL_REASON,
  automationStudioNodeReplayStatus,
  automationStudioNodeReplayStepCall,
  automationStudioNodeReplayToolId,
  automationStudioNodeReplayVerifyCall,
  type AutomationStudioNodeReplayPass
} from "./replay.ts";

/** A do-while or a while over a check whose passes, `AUTOMATION_STUDIO_REPEAT_NO_PROGRESS_LIMIT` in a row, made no progress (header). */
export const AUTOMATION_STUDIO_FLOW_DRAFT_REPLAY_NO_PROGRESS_CODE = "core.replay.no_progress";

/** A step whose state binding had nothing to take its value from: nothing was sent. */
export const AUTOMATION_STUDIO_FLOW_DRAFT_REPLAY_UNRESOLVED_BINDING_CODE = "core.replay.unresolved_binding";

/**
 * The member of a replayed read's answer that names its rows: the judge's key
 * (`../../result-verification/build-test/read-rows.ts`), held to it by type.
 * Imported as a type only: any value import out of `result-verification`
 * here (that module, or `read-account/alone-rows.ts`) closes a cycle back into
 * the llm barrel, and with it the service's build tests
 * (`../../tests/service-authoring/tests/confirm-requests-build.test.ts`)
 * failed `flow_bootstrap.pre_provider_validation_failed`.
 */
const READ_ROWS_KEY: typeof AUTOMATION_STUDIO_BUILD_TEST_READ_ROWS_KEY = "readRows";

/** What a row label the screen refuses is written as: the judge's word (`../../result-verification/read-account/alone-rows.ts`). */
const WITHHELD_LABEL = "(withheld)";

/** The For Each node the assembler builds a list loop from, whose bound the test applies. */


/**
 * What the test needs to know of a step's node: its ports. Structurally the
 * build's catalog entry (`../../flow-bootstrap/plan/contracts.ts`), so a caller
 * hands its node lookup over as it is.
 */
export type AutomationStudioFlowDraftReplayNode = {
  inputs: readonly { id: string }[];
  outputs: readonly { id: string; type: string }[];
  outputAction?: { required: true; fixed?: string; allowed?: string[] };
};

/** The node a step names, by the step's `actionId`, or nothing for a node the caller cannot describe. */
export type AutomationStudioFlowDraftReplayNodeOf = (nodeId: string) => AutomationStudioFlowDraftReplayNode | undefined;

/**
 * The full definition of the node a step names, by its `actionId`: what a call
 * needs to carry the record output assembly writes on that step's node
 * (`./replay.ts`, read-list S1), so the test's read sends what the stored
 * Flow's read sends. The catalog entry `nodeOf` answers is what the model is
 * shown and holds no parameter's control, so the two are looked up apart.
 */
export type AutomationStudioFlowDraftReplayDefinitionOf = (nodeId: string) => AutomationStudioNodeDefinition | undefined;

/** One call's answer as the replay reads it; `readable: false` is a failed step, never a skipped one (`./replay-draft.ts`). */
export type AutomationStudioFlowDraftReplayAnswer =
  | { readable: true; result: NonNullable<ReturnType<typeof automationStudioLlmEvidenceParseToolExecutionResult>> }
  | { readable: false };

/**
 * What one call of the test answered, for a judge of what the build did. A
 * pass of a repeat says which, of how many (`pass`, `of`).
 *
 * `records` are the rows a read stored in this test, its answer's
 * `outputs.records` (see `automationStudioFlowDraftReplayStoredRecords`): Core's
 * own, for the answer the build-test judge is shown
 * (`../../result-verification/build-test/stores.ts`, read-list design 5.1).
 * Never evidence: nothing a model or a step log is sent reads them, and every
 * reader of an observation that sends anything sends its `evidence` alone.
 */
export type { AutomationStudioFlowDraftReplayObservation } from "./observation.ts";

/**
 * A repeat the test runs as the Flow would: over the list's rows, while its
 * check holds, or pass by pass until its last member ends it (`do-while`, at
 * most `most` passes when its author set one). A list's `labels` are its read's screened
 * `readRows.rows`, when it answered them: label n names row n.
 */
export type AutomationStudioFlowDraftReplaySpanPlan =
  | { kind: "list"; members: AutomationStudioFlowDraftStep[]; over: AutomationStudioFlowDraftStep; rows: JsonObject[]; labels?: readonly string[] }
  | { kind: "while"; members: AutomationStudioFlowDraftStep[]; over: AutomationStudioFlowDraftStep }
  | { kind: "do-while"; members: AutomationStudioFlowDraftStep[]; most?: number };

/** The passes an author's `most` allows a do-while, or nothing when none was written (header). */
function repeatBound(most?: number): number | undefined {
  return typeof most === "number" && Number.isInteger(most) && most > 0 ? most : undefined;
}

/**
 * The repeat that starts at `run[index]`, planned, or nothing when it is not
 * one the test can run as a loop (see the header). `asked` is what this walk
 * already asked a step, and how.
 */
export function automationStudioFlowDraftReplaySpanPlan(input: {
  steps: readonly AutomationStudioFlowDraftStep[];
  run: readonly AutomationStudioFlowDraftStep[];
  index: number;
  nodeOf?: AutomationStudioFlowDraftReplayNodeOf | undefined;
  asked(step: AutomationStudioFlowDraftStep): { answer: AutomationStudioFlowDraftReplayAnswer; mode: AutomationStudioFlowDraftReplayMode } | undefined;
}): AutomationStudioFlowDraftReplaySpanPlan | undefined {
  const first = input.run[input.index];
  const routing = first?.routing;
  if (!first || routing?.kind !== "repeat") return undefined;
  // A do-while names no earlier step: it is planned from its routing alone, and never reaches the plans over one (see the header).
  if (automationStudioFlowDraftRepeatIsWhile(routing)) {
    const members = automationStudioFlowDraftReplaySpanMembers(input.steps, input.run, input.index, routing.through);
    // A run that stops before the span's last step -- the steps a rerun's put-back does again before that very step --
    // has nothing that could end the loop: it is not run as one (see the header).
    if (automationStudioFlowDraftStepId(members.at(-1)!) !== routing.through) return undefined;
    const most = repeatBound(routing.most);
    return { kind: "do-while", members, ...(most === undefined ? {} : { most }) };
  }
  if (!input.nodeOf) return undefined;
  const over = input.run.slice(0, input.index).find((candidate) => automationStudioFlowDraftStepId(candidate) === routing.over);
  const asked = over ? input.asked(over) : undefined;
  if (!over || !asked || asked.mode !== "replay" || !asked.answer.readable) return undefined;
  const node = input.nodeOf(over.actionId);
  if (!node) return undefined;
  // A list that did not replay gave no rows, and a check that did not hold runs the span zero times: neither is a loop to run.
  if (automationStudioNodeReplayStatus(asked.answer.result.resultCode, "replay") !== "replayed") return undefined;
  const members = automationStudioFlowDraftReplaySpanMembers(input.steps, input.run, input.index, routing.through);
  const port = node.outputs.find((output) => output.type === "array")?.id;
  // A check is asked again on every pass, so the assembler puts it right before the span.
  if (port === undefined) return input.run[input.index - 1] === over ? { kind: "while", members, over } : undefined;
  const rows = asked.answer.result.outputs?.[port];
  if (!Array.isArray(rows) || !rows.every(isRecord)) return undefined;
  const all = rowLabels(asked.answer.result.evidence);
  // A repeat with most takes only the list's first rows, as For Each's stop after does in the Flow (F5).
  const taken = routing.most === undefined ? rows : rows.slice(0, routing.most);
  const labels = routing.most === undefined ? all : all?.slice(0, routing.most);
  return { kind: "list", members, over, rows: taken, ...(labels ? { labels } : {}) };
}

/**
 * The labels of the rows a list read answered, one per row in its order, each
 * screened by the check the build-test judge's `readRows.rows` labels pass
 * (`screenAutomationStudioLlmEvidence` on `{ column: label }`, in
 * `../../result-verification/read-account/alone-rows.ts`), no denied column
 * known here: a credential-shaped label is written `(withheld)`. Only the
 * label cell; a row's other cells are never read. Nothing when it named none.
 */
function rowLabels(evidence: JsonValue): readonly string[] | undefined {
  const named = isRecord(evidence) ? evidence[READ_ROWS_KEY] : undefined;
  const rows = isRecord(named) ? named.rows : undefined;
  if (!Array.isArray(rows) || rows.length === 0) return undefined;
  const labels: string[] = [];
  for (const row of rows) {
    const cell = isRecord(row) ? Object.entries(row)[0] : undefined;
    if (cell === undefined || typeof cell[1] !== "string") continue;
    const found = screenAutomationStudioLlmEvidence({ [cell[0]]: cell[1] }, []);
    labels.push(found.deniedKey || found.secretShaped ? WITHHELD_LABEL : cell[1]);
  }
  return labels.length ? labels : undefined;
}

/**
 * The members of the span starting at `run[index]`, in order: the draft's
 * proposed steps from it through `through` (`../../flow-draft/routing.ts`),
 * those of them this walk runs, contiguous from `index`. Just the first when
 * `through` does not come after it.
 */
export function automationStudioFlowDraftReplaySpanMembers(steps: readonly AutomationStudioFlowDraftStep[], run: readonly AutomationStudioFlowDraftStep[], index: number, through: string): AutomationStudioFlowDraftStep[] {
  const first = run[index]!;
  const start = steps.indexOf(first);
  const end = steps.findIndex((candidate) => automationStudioFlowDraftStepId(candidate) === through);
  const ids = new Set(start < 0 || end < start ? [automationStudioFlowDraftStepId(first)] : steps.slice(start, end + 1).map(automationStudioFlowDraftStepId));
  const members: AutomationStudioFlowDraftStep[] = [];
  for (const step of run.slice(index)) {
    if (!ids.has(automationStudioFlowDraftStepId(step))) break;
    members.push(step);
  }
  return members;
}

/** Whether a node takes the row a pass is on: it declares the input a For Each hands the row to. */
export function automationStudioFlowDraftReplayTakesRow(node: AutomationStudioFlowDraftReplayNode | undefined): boolean {
  return node?.inputs.some((input) => input.id === AUTOMATION_STUDIO_NODE_REPLAY_ITEM_KEY) === true;
}

/** A step's outputs in this test, only when it was asked to run and ran: a step checked, remembered or failed produced nothing. */
export function automationStudioFlowDraftReplayProduced(answer: AutomationStudioFlowDraftReplayAnswer, mode: AutomationStudioFlowDraftReplayMode): JsonObject | undefined {
  if (!answer.readable || mode !== "replay" || answer.result.resultCode !== AUTOMATION_STUDIO_NODE_REPLAY_RESULT_CODES.replayed) return undefined;
  const outputs = answer.result.outputs;
  return isRecord(outputs) ? outputs : undefined;
}

/**
 * The rows a read stored in this test: its answer's `outputs.records`, where
 * Core's capture writes a read's rows (`../../executor/record-capture.ts`) and
 * a domain's replay sends them, checked against the read's schema. Only from a
 * step asked to run that ran, as `automationStudioFlowDraftReplayProduced`;
 * nothing for rows that are not records.
 */
export function automationStudioFlowDraftReplayStoredRecords(answer: AutomationStudioFlowDraftReplayAnswer, mode: AutomationStudioFlowDraftReplayMode): JsonObject[] | undefined {
  const records = automationStudioFlowDraftReplayProduced(answer, mode)?.records;
  return Array.isArray(records) && records.every(isRecord) ? records : undefined;
}

/**
 * The call one step is sent with: its bindings resolved against `{item: row}`
 * on a pass of a list, so an input takes its test value, and against
 * `earlier`, what earlier steps produced in this test; the row under `item`
 * when the node takes it, and then no `produced`, which describes the
 * explored row. `unresolved` names the paths nothing answered; nothing is
 * sent then. Nothing at all for a step with nothing to run it with. With the
 * node's full `definition`, the call carries the record output assembly writes
 * on the step's node, as the stored Flow's does; with the whole draft (`steps`),
 * a read a repeat walks keeps the row fields that repeat reads (`./row-fields.ts`).
 */
export function automationStudioFlowDraftReplayPassCall(
  step: AutomationStudioFlowDraftStep,
  mode: AutomationStudioFlowDraftReplayMode,
  row?: { item: JsonObject; takesRow: boolean },
  node?: AutomationStudioFlowDraftReplayNode,
  earlier?: Record<string, JsonValue>,
  definition?: AutomationStudioNodeDefinition,
  partOf?: AuthoringPartOfStep,
  namedColumns?: readonly string[],
  steps?: readonly AutomationStudioFlowDraftStep[],
  callerInputs?: Readonly<Record<string, JsonValue>>
): { value: JsonObject } | { unresolved: string[] } | undefined {
  const scheduled = automationStudioFlowDraftScheduledCandidateCall(step);
  if (step.scheduledCandidate !== undefined && (!scheduled || !node?.outputAction?.fixed)) return undefined;
  const parameters = (scheduled?.input ?? step.ranWith)?.parameters;
  const pass: AutomationStudioNodeReplayPass = {};
  if (isRecord(parameters) && automationStudioFlowDraftHoldsBinding(parameters)) {
    const output = isRecord(parameters.recordOutput) ? parameters.recordOutput : undefined;
    const process = output?.process;
    const automatic = isRecord(process) && Object.hasOwn(process, "declaration");
    const current = automatic ? automationStudioProcessingInputs({ process, schema: output?.schema, inputs: callerInputs }) : undefined;
    if (current && !current.ok) return { unresolved: current.missingPaths };
    const authored = current?.ok ? { ...parameters, recordOutput: { ...output, process: current.process } } : parameters;
    // A run's secret input answers a binding to its name (`../../../run-secrets/`), so a build's test types the secret, never the stand-in the model wrote as its test value.
    const resolved = resolveAutomationNodeParameterValues(authored, { ...(automationStudioRunSecrets() ?? {}), ...(callerInputs ?? {}), ...(earlier ?? {}), ...(row ? { item: row.item } : {}) });
    if (resolved.missingPaths.length) return { unresolved: resolved.missingPaths };
    pass.parameters = resolved.values;
  }
  if (row?.takesRow) pass.item = row.item;
  const value = mode === "verify" ? automationStudioNodeReplayVerifyCall(step, pass, definition, partOf, namedColumns, steps) : automationStudioNodeReplayStepCall(step, pass, definition, partOf, namedColumns, steps);
  if (!value) return undefined;
  if (pass.item !== undefined) delete value.produced;
  return { value };
}

/** What running a span needs from the walker that found it. */
export type AutomationStudioFlowDraftReplaySpanRunInput = {
  plan: AutomationStudioFlowDraftReplaySpanPlan;
  /** Absent only for a do-while, which is planned without one: no member then takes a row. */
  nodeOf?: AutomationStudioFlowDraftReplayNodeOf | undefined;
  /** Each member's full node definition, so a pass's read carries its assembled record output. */
  definitionOf?: AutomationStudioFlowDraftReplayDefinitionOf | undefined;
  /** Which plan part each member serves, so the test writes the record output the saved Flow has (`../../flow-bootstrap/record-defaults/`). */
  partOf?: AuthoringPartOfStep | undefined;
  /** The columns the instruction names, so a pass's read declares the saved Flow's columns (`./replay.ts`). */
  namedColumns?: readonly string[] | undefined;
  /** `row` is the row of a list's pass, absent elsewhere; a forward run reads it (`./forward.ts`). */
  modeOf(step: AutomationStudioFlowDraftStep, row?: JsonObject): AutomationStudioFlowDraftReplayMode;
  callIdOf(step: AutomationStudioFlowDraftStep): string;
  send(callId: string, step: AutomationStudioFlowDraftStep, value: JsonObject): Promise<AutomationStudioFlowDraftReplayAnswer>;
  /** Whether a member with a pass that did not pass ends the whole walk there (a part run). Absent, every pass runs. */
  stops?: ((step: AutomationStudioFlowDraftStep) => boolean) | undefined;
  /** The verified step before the span whose withheld effect a member may have needed (`../../flow-draft/verify-only.ts`). */
  withheldBy?: number | undefined;
  /** What the steps before the span really produced in this test, as run state (see the header). */
  earlier?: Record<string, JsonValue> | undefined;
  /** A forward run's questions (`./forward.ts`): a list's row already done is left out whole. Absent, every row runs, as always. */
  forward?: Pick<AutomationStudioFlowDraftReplayForward, "rowDone" | "passed" | "answeredDone" | "callerInputs"> | undefined;
};

/** What a span answered: an outcome per member that ran, what the calls showed, the first page that did not pass, and whether the walk stops. */
export type AutomationStudioFlowDraftReplaySpanRunResult = {
  outcomes: AutomationStudioFlowDraftReplayOutcome[];
  observations: ReplayObservation[];
  evidence?: { callId: string; toolId: string; value: JsonValue };
  stopped: boolean;
  /** A forward run's list: the rows done, left out as already done, and failed on. Absent without `forward`, and for a repeat of no list. */
  rows?: AutomationStudioFlowDraftReplayRowCounts;
  /** A forward run's rows a step failed on, by their labels (`./forward.ts`). Absent when there were none. */
  rowsNotDone?: string[];
  /** Those of `rowsNotDone` where a step failed for another reason than finding the row's own control, so something may have been done to them. */
  rowsStepFailed?: string[];
  /** The step position that stopped the span mid-loop (`target_not_found`), when `stopped` is true. */
  stoppedAt?: number;
  /** A forward-run repeat row whose target was missing from the current view, stopping further passes. */
  targetNotFound?: { step: number; row: string; evidence: JsonValue };
};

/** Run a planned span, pass by pass (see the header). */
export async function automationStudioFlowDraftReplaySpanRun(input: AutomationStudioFlowDraftReplaySpanRunInput): Promise<AutomationStudioFlowDraftReplaySpanRunResult> {
  const { plan } = input;
  const passes = new Map<AutomationStudioFlowDraftStep, AutomationStudioFlowDraftReplayPass[]>(plan.members.map((member) => [member, []]));
  const observations: ReplayObservation[] = [];
  let evidence: AutomationStudioFlowDraftReplaySpanRunResult["evidence"];
  let stopped = false;
  let stoppedAt: number | undefined;
  let targetNotFound: AutomationStudioFlowDraftReplaySpanRunResult["targetNotFound"];
  let targetFailure: { step: number; evidence: JsonValue } | undefined;
  let count = 0;
  let rowsDone = 0;
  let skipped = 0;
  let rowsFailed = 0;
  const rowsNotDone: string[] = [];
  const rowsStepFailed: string[] = [];
  // Whether the last pass may have left the page somewhere the next cannot start from (`./forward.ts`).
  let elsewhere = false;
  const observe = (step: AutomationStudioFlowDraftStep, callId: string, answer: AutomationStudioFlowDraftReplayAnswer, status: AutomationStudioFlowDraftReplayPass["status"], pass: number, mode: AutomationStudioFlowDraftReplayMode): void => {
    if (!answer.readable) return;
    // The rows this pass's read stored, beside its evidence and never in it (see the observation's type).
    const records = automationStudioFlowDraftReplayStoredRecords(answer, mode);
    observations.push(observeReplay({ step: step.position, stepId: automationStudioFlowDraftStepId(step), pass, consequences: step.ranWith?.consequences ?? step.input.consequences }, answer.result, records));
    if (status !== "replayed" && !evidence) evidence = { callId, toolId: automationStudioNodeReplayToolId(step), value: answer.result.evidence };
  };
  // A call of pass `pass`, sent inside its step-log pass scope (see the header).
  const sendPass = (pass: number, callId: string, step: AutomationStudioFlowDraftStep, value: JsonObject): Promise<AutomationStudioFlowDraftReplayAnswer> => {
    const label = plan.kind === "list" ? plan.labels?.[pass - 1] : undefined;
    const of = plan.kind === "list" ? plan.rows.length : undefined;
    return automationStudioLlmStepLogScope.pass({ pass, ...(of !== undefined ? { of } : {}), ...(label !== undefined ? { row: label } : {}) }, () => input.send(callId, step, value));
  };
  // The member whose `ended` answer ends a do-while (see the header).
  const ender = plan.kind === "do-while" ? plan.members.at(-1) : undefined;
  // What each pass got done, by the engine's own rule (header).
  const progress = new AutomationStudioLoopProgress();
  let stoodStill = false;
  const weigh = (answer: AutomationStudioFlowDraftReplayAnswer, mode: AutomationStudioFlowDraftReplayMode): void => {
    if (!answer.readable) return;
    const digests = answer.result.stateDigests;
    progress.step({ rows: automationStudioFlowDraftReplayStoredRecords(answer, mode), before: digests?.before, after: digests?.after, unchanged: answer.result.targetsUnchanged === true });
  };
  const gotNowhere = (bounded: boolean): boolean => progress.end(bounded) >= AUTOMATION_STUDIO_REPEAT_NO_PROGRESS_LIMIT;
  // One pass of every member, on `row` for a list: `stopped` when the walk
  // stops, `ended` when a do-while's last member ended the loop, `failed` when
  // a member did not pass, else `passed`.
  const runPass = async (pass: number, row?: JsonObject): Promise<"stopped" | "ended" | "failed" | "passed" | "no_more" | "row_missing" | "step_failed" | "held_done" | "target_not_found"> => {
    targetFailure = undefined;
    // A forward pass on a row: a step that does not pass closes this pass, and no other (`./forward.ts`).
    const ownPass = row !== undefined && input.forward !== undefined;
    // A lasting step of this pass that landed.
    let landed = false;
    // What the members before this one produced on this pass, and nothing of the pass before.
    const produced = new Map<string, JsonObject>();
    let ended = false;
    let failed = false;
    // A member other than a do-while's last that answered `ended`: the list has no more pages, so no pass after this one can move it (see the header).
    let noMore = false;
    // A step of this pass went as a page-level link, and none since has found its row again (`./forward.ts`).
    let leftBehind = false;
    const comeBack = async (after: number, earlier: Record<string, JsonValue>): Promise<void> => {
      // A first step that did not pass moved nothing, so the page is where the pass found it.
      if (after === 0) return;
      let cameBack = false;
      // No lasting act is sent after this, and a pass that got past its first step still comes back (`./forward.ts`).
      for (const later of plan.members.slice(after + 1).filter(declaresNothing)) {
        const back = automationStudioFlowDraftReplayPassCall(later, "replay", { item: row!, takesRow: automationStudioFlowDraftReplayTakesRow(input.nodeOf?.(later.actionId)) }, input.nodeOf?.(later.actionId), earlier, input.definitionOf?.(later.actionId), input.partOf, input.namedColumns, undefined, input.forward?.callerInputs);
        const answer = back && "value" in back ? await sendPass(pass, `${input.callIdOf(later)}.pass.${pass}`, later, back.value) : undefined;
        cameBack = later === plan.members.at(-1) && answer?.readable === true && automationStudioNodeReplayStatus(answer.result.resultCode, "replay") === "replayed";
      }
      elsewhere = !cameBack;
    };
    for (const [at, member] of plan.members.entries()) {
      const mode = input.modeOf(member, row);
      const node = input.nodeOf?.(member.actionId);
      const earlier = { ...(input.earlier ?? {}), ...automationStudioFlowDraftStepOutputsState(produced) };
      const built = automationStudioFlowDraftReplayPassCall(member, mode, row ? { item: row, takesRow: automationStudioFlowDraftReplayTakesRow(node) } : undefined, node, earlier, input.definitionOf?.(member.actionId), input.partOf, input.namedColumns, undefined, input.forward?.callerInputs);
      if (ownPass && at === 0 && elsewhere && built && "value" in built) built.value[AUTOMATION_STUDIO_NODE_REPLAY_REACH_KEY] = true;
      if (leftBehind && !declaresNothing(member)) {
        passes.get(member)!.push({ pass, status: "failed", resultCode: AUTOMATION_STUDIO_NODE_REPLAY_RESULT_CODES.unreproducible });
        await comeBack(at, earlier);
        return "row_missing";
      }
      let answered: AutomationStudioFlowDraftReplayPass;
      // A forward pass on a row, whose own control the host could not find (`./forward.ts`).
      let rowMissing = false;
      // The record refused this step as already done (`./forward.ts`).
      let heldDone = false;
      // A forward pass on a row whose saved target is not present in the current view.
      let targetMissing = false;
      if (built && "unresolved" in built) answered = { pass, status: "failed", resultCode: AUTOMATION_STUDIO_FLOW_DRAFT_REPLAY_UNRESOLVED_BINDING_CODE };
      else {
        const callId = `${input.callIdOf(member)}.pass.${pass}`;
        const answer: AutomationStudioFlowDraftReplayAnswer = built ? await sendPass(pass, callId, member, built.value) : { readable: false };
        // The loop ending on its last member's `ended` is that pass passing, not the step failing.
        const answeredEnded = answer.readable && answer.result.resultCode === AUTOMATION_STUDIO_NODE_REPLAY_RESULT_CODES.ended;
        const ends = member === ender && answeredEnded;
        if (ends) ended = true;
        else if (answeredEnded) noMore = true;
        rowMissing = row !== undefined && input.forward !== undefined && answer.readable && answer.result.resultReason === AUTOMATION_STUDIO_NODE_REPLAY_ROW_CONTROL_NOT_FOUND_REASON;
        if (row !== undefined && input.forward !== undefined && answer.readable) {
          if (answer.result.resultReason === AUTOMATION_STUDIO_NODE_REPLAY_ROW_LEFT_BEHIND_REASON) leftBehind = true;
          else if (answer.result.resultReason === AUTOMATION_STUDIO_NODE_REPLAY_ROW_OWN_CONTROL_REASON) leftBehind = false;
        }
        heldDone = ownPass && answer.readable && input.forward?.answeredDone?.(answer.result.resultCode) === true;
        targetMissing = ownPass && !noMore && !heldDone && !rowMissing && isTargetNotFoundFailure(answer);
        if (targetMissing && answer.readable) targetFailure = { step: member.position, evidence: answer.result.evidence };
        const status = rowMissing || targetMissing ? "failed" : ends || heldDone ? "replayed" : answer.readable ? automationStudioNodeReplayStatus(answer.result.resultCode, mode) : "failed";
        answered = { pass, status, ...(answer.readable && answer.result.resultCode ? { resultCode: answer.result.resultCode } : {}) };
        observe(member, callId, answer, status, pass, mode);
        weigh(answer, mode);
        if (answer.readable) input.forward?.passed?.(member, row, answer.result);
        const outputs = automationStudioFlowDraftReplayProduced(answer, mode);
        if (outputs) produced.set(automationStudioFlowDraftStepId(member), outputs);
      }
      passes.get(member)!.push(answered);
      if (heldDone) {
        await comeBack(at, earlier);
        return "held_done";
      }
      if (rowMissing) {
        await comeBack(at, earlier);
        return landed && declaresNothing(member) ? "passed" : "row_missing";
      }
      if (targetMissing) {
        await comeBack(at, earlier);
        if (landed && declaresNothing(member)) return "passed";
        return "target_not_found";
      }
      if (answered.status !== "replayed") {
        failed = true;
        if (ownPass && !noMore) {
          await comeBack(at, earlier);
          return landed && declaresNothing(member) ? "passed" : "step_failed";
        }
        if (input.stops?.(member)) return "stopped";
      } else if (mode === "replay" && !declaresNothing(member)) landed = true;
    }
    // A span of one step did not set out to leave its list; one of more is back only by a last step that moves and leaves nothing (`./forward.ts`).
    if (ownPass) elsewhere = plan.members.length > 1 && !declaresNothing(plan.members.at(-1)!);
    return noMore ? "no_more" : failed ? "failed" : ended ? "ended" : "passed";
  };
  if (plan.kind === "list") {
    const mutatingActions = plan.members.filter((member) => member.effect === "mutate").map((member) => member.actionId);
    for (const [at, row] of plan.rows.entries()) {
      count = at + 1;
      // A row that already took its act sends nothing: its pass is left out and counted (`./forward.ts`).
      if (input.forward?.rowDone(row, mutatingActions.length > 0 ? mutatingActions : undefined)) {
        skipped += 1;
        continue;
      }
      const ran = await runPass(count, row);
      if (ran === "held_done") {
        skipped += 1;
        continue;
      }
      if (ran === "target_not_found") {
        const named = plan.labels?.[count - 1] ?? `row ${count}`;
        rowsFailed += 1;
        rowsNotDone.push(named);
        stopped = true;
        if (targetFailure) {
          stoppedAt = targetFailure.step;
          targetNotFound = { step: targetFailure.step, row: named, evidence: targetFailure.evidence };
        }
        break;
      }
      if (ran === "row_missing" || ran === "step_failed") {
        const named = plan.labels?.[count - 1] ?? `row ${count}`;
        rowsFailed += 1;
        rowsNotDone.push(named);
        if (ran === "step_failed") rowsStepFailed.push(named);
        continue;
      }
      if (ran === "stopped" || ran === "failed") rowsFailed += 1;
      else rowsDone += 1;
      if (ran === "stopped") { stopped = true; break; }
      // A member that answered `ended` is never sent again: the list it moves has no more pages (see the header).
      if (ran === "no_more") break;
    }
  } else if (plan.kind === "do-while") {
    // A last member the test only checks never moves on, so the span runs once.
    const once = ender !== undefined && input.modeOf(ender) === "verify";
    // Reaching an author's `most` ends the loop as the Repeat node's `done` does: no failure (see the header).
    while (plan.most === undefined || count < plan.most) {
      count += 1;
      progress.begin();
      const ran = await runPass(count);
      if (ran === "stopped") { stopped = true; break; }
      // Ended, or a pass that did not pass, which would stop the Flow there.
      if (ran !== "passed" || once) break;
      // An author's last pass ends the loop whatever it did, as the Repeat's `done` does.
      if (plan.most !== undefined && count >= plan.most) break;
      // Passes in a row that made no progress, past the Repeat's own tolerance: the last member fails the last of them (see the header).
      stoodStill = gotNowhere(plan.most !== undefined);
      if (stoodStill) break;
    }
  } else {
    // The check was asked on its own line just before this, and holds: the walker planned this span only on its answer.
    const checkMode = input.modeOf(plan.over);
    // A body the test only checks never does what would end the loop, so it runs once.
    const once = plan.members.some((member) => input.modeOf(member) === "verify");
    let holds = true;
    while (holds) {
      count += 1;
      progress.begin();
      const ran = await runPass(count);
      if (ran === "stopped") { stopped = true; break; }
      if (once || ran === "no_more") break;
      const built = automationStudioFlowDraftReplayPassCall(plan.over, checkMode, undefined, undefined, input.earlier, undefined, undefined, undefined, undefined, input.forward?.callerInputs);
      if (!built || "unresolved" in built) break;
      const callId = `${input.callIdOf(plan.over)}.pass.${count + 1}`;
      const answer = await sendPass(count + 1, callId, plan.over, built.value);
      holds = answer.readable && automationStudioNodeReplayStatus(answer.result.resultCode, checkMode) === "replayed";
      // The answer that ends the loop is the loop ending, not a step failing.
      observe(plan.over, callId, answer, "replayed", count + 1, checkMode);
      weigh(answer, checkMode);
      // The check still holds: passes in a row that made no progress will not end it, past the Repeat's own tolerance (see the header).
      stoodStill = gotNowhere(false) && holds;
      if (stoodStill) break;
    }
  }
  for (const observation of observations) observation.of = count;
  const outcomes: AutomationStudioFlowDraftReplayOutcome[] = [];
  for (const member of plan.members) {
    const list = passes.get(member)!;
    // A walk that stopped before a member ran leaves it without an outcome, as a straight step after a stop has none.
    if ((stopped || rowsNotDone.length > 0) && !list.length) continue;
    outcomes.push(memberOutcome(member, list, input.modeOf(member), input.withheldBy, stoodStill && member === (ender ?? plan.members.at(-1))));
  }
  return { outcomes, observations, ...(evidence ? { evidence } : {}), stopped, ...(stoppedAt === undefined ? {} : { stoppedAt }), ...(targetNotFound ? { targetNotFound } : {}), ...(input.forward && plan.kind === "list" ? { rows: { done: rowsDone, skipped, failed: rowsFailed } } : {}), ...(rowsNotDone.length > 0 ? { rowsNotDone } : {}), ...(rowsStepFailed.length > 0 ? { rowsStepFailed } : {}) };
}

/** Whether a forward-pass failure reports a missing row target (`environment.target_not_found`) rather than a card control or uncertain outcome. */
function isTargetNotFoundFailure(answer: AutomationStudioFlowDraftReplayAnswer): boolean {
  if (!answer.readable) return false;
  const { result } = answer;
  if (result.resultReason === AUTOMATION_STUDIO_NODE_REPLAY_ROW_CONTROL_NOT_FOUND_REASON || result.resultReason === "outcome_uncertain") return false;
  if (result.failure?.code === "environment.target_not_found" || result.failure?.category === "target_not_found") return true;
  return typeof result.evidence === "object" && result.evidence !== null && !Array.isArray(result.evidence) && result.evidence.code === "environment.target_not_found";
}

/** Whether a step says, in what it ran with, that it leaves nothing behind. One that says nothing has not said so. */
function declaresNothing(step: AutomationStudioFlowDraftStep): boolean {
  const declared = step.ranWith?.consequences;
  return Array.isArray(declared) && declared.length === 0;
}

/** One member's outcome from its passes: its first pass that did not pass, else `replayed` (see the header). */
function memberOutcome(
  step: AutomationStudioFlowDraftStep,
  passes: AutomationStudioFlowDraftReplayPass[],
  mode: AutomationStudioFlowDraftReplayMode,
  withheldBy: number | undefined,
  stoodStill = false
): AutomationStudioFlowDraftReplayOutcome {
  const blocking = passes.find((pass) => pass.status !== "replayed");
  const status = stoodStill ? "failed" : blocking?.status ?? "replayed";
  const resultCode = stoodStill ? AUTOMATION_STUDIO_FLOW_DRAFT_REPLAY_NO_PROGRESS_CODE : (blocking ?? passes[0])?.resultCode;
  return {
    step: step.position,
    stepId: automationStudioFlowDraftStepId(step),
    actionId: step.actionId,
    status,
    ...(resultCode ? { resultCode } : {}),
    ...(mode === "verify" ? { mode } : {}),
    ...(status !== "replayed" && withheldBy !== undefined ? { withheldBy, excused: "withheld" as const } : {}),
    passes
  };
}

function isRecord(value: JsonValue | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
