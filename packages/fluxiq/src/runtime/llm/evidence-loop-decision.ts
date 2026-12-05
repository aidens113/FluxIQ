// How the loop reads what a provider said, and writes what it may say.
//
// This is the loop's grammar, kept apart from the loop that runs on it. One
// module decides what shapes a decision may take, what a tool call's result
// has to look like to count as one, and whether a completion check answered in
// the vocabulary it was asked in; `evidence-loop.ts` decides what to do about
// each answer. The split is the reason a new decision kind is a change here
// and a case there, rather than one file that both defines the language and
// acts on it.
//
// Nothing in here reaches outside its argument. Every function is total: it
// answers with the value it could read, or with nothing, and never throws at a
// provider that replied badly -- the loop is what decides whether a reply it
// could not read ends the run or is fed back.

import type { JsonObject, JsonValue } from "../../core/index.ts";
import { automationStudioDatasetCaptureData } from "../../engine/automation/records/source/index.ts";
import { isJsonValue } from "./evidence-value/index.ts";
import { parseAutomationStudioRecordSchema, parseAutomationStudioTargetActionabilityRecord, projectAutomationStudioFailureControlRecord, type AutomationStudioFailureRecord, type AutomationStudioTargetActionabilityRecord } from "@fluxiq/contracts/automation";
import {
  AUTOMATION_STUDIO_FLOW_DRAFT_ACT_ID,
  AUTOMATION_STUDIO_FLOW_DRAFT_EDIT_CHANGES,
  AUTOMATION_STUDIO_FLOW_DRAFT_EDIT_SCHEMA,
  AUTOMATION_STUDIO_FLOW_DRAFT_ROUTE_PLACE_VALUE,
  type AutomationStudioFlowDraftAmendment,
  type AutomationStudioFlowDraftStepReplay,
  type AutomationStudioFlowDraftStepToggle,
  automationStudioFlowDraftConditionAccount,
  automationStudioFlowDraftControlWords,
  automationStudioFlowDraftHoldsBinding,
  automationStudioFlowDraftRunNowBindings,
  automationStudioFlowDraftTranslateBindings,
  automationStudioAuthoredProcessingIssue,
  automationStudioAuthoredProcessingAmendmentsIssue,
  type AutomationStudioFlowDraftEditChange,
  type AutomationStudioFlowDraftBindingContext
} from "../flow-authoring/draft/index.ts";
import type { AutomationStudioLlmUsageSummary } from "./harness/index.ts";
import { automationStudioLlmEvidenceDiagnostic } from "./evidence-diagnostic/index.ts";
import { automationStudioLlmDraftStatementChanged, automationStudioLlmDraftStatementChosen } from "./draft-statement/index.ts";
import type {
  AutomationStudioLlmEvidenceRestoredStep,
  AutomationStudioLlmEvidenceCompletionCheck,
  AutomationStudioLlmEvidenceLoopDecision,
  AutomationStudioLlmEvidenceTool,
  AutomationStudioLlmEvidenceToolExecutionResult
} from "./evidence-loop.ts";
import type { AutomationStudioLlmEvidenceToolFailureCode, AutomationStudioLlmEvidenceToolResultCheck } from "./tool-failure.ts";
import { automationStudioLlmActionBatchSchema, automationStudioLlmActionBatchRead } from "./action-batch/grammar/index.ts";
import { automationStudioLlmNormalizedCompleteDecision } from "./decision-reading/index.ts";

/** Provider-neutral decision policy for bounded evidence loops. Provider adapters
 * should include this policy in their structured-decision instruction.
 *
 * The last two sentences were added after a live creation campaign in which
 * every built Flow only read and none acted. The policy already said, rightly,
 * never to mutate merely to perform a step that belongs in the generated
 * result; nothing said the converse, that a refusal here is not a refusal
 * there. Offered only tools that decline to act, and refused when it asked one
 * to, the model read the whole exercise as "acting is unavailable" and wrote
 * the only shape it had seen accepted.
 *
 * t1037 (user, 2026-11-25): Core drafts the Flow from the steps that worked, so the
 * clauses say a step joins by working and the model edits the draft.
 *
 * The "unless the result is a Flow built from the steps you run" clause was
 * added 2026-09-30 (lane t195). A draft is the steps the build ran, so "never
 * mutate to perform a workflow step" told a drafting model not to build its
 * Flow, and "never repeat a successful mutation" read as "act on one row
 * only": live run `run-munnop9n-5475d593` pressed one Confirm of four and
 * never said repeat.
 *
 * t252 (user, 2026-10-02: "if the task is repetitive, it should be smart and
 * make a flow that loops, takes params"): "run each step it needs once and add
 * it" read as "a step must be run to be in the Flow", so repetitive work was
 * performed item by item. The clause now says to run to learn, that a step may
 * be written once what was seen is enough, that repetitive work is a loop, and
 * that a value that changes is bound. Live run `run-mustzxhi-2e2cda87` read
 * "a value that changes ... is bound" as covering a press's target and tried
 * to bind one about 12 times: what is bound is a value a step typed, or a
 * read's condition, and a press's control or option never is.
 *
 * The filter sentence is t606's (A8 towels `run-mv8p37k8-f1a90624`): a
 * request clause no row prints was answerable only through the site's own
 * filter, under a group heading that named it, and the builder read every row
 * and then opened each item's page instead. The example is a library
 * catalogue's format filter, a kind of site and an act no Lab scenario has.
 *
 * The sentence after it is t690's (t686, fix 2's last line): two filters whose
 * options are each one word of one request phrase keep rows meeting each word
 * apart, never shown to meet the phrase, so a row's own text is what the read
 * tests. Its example is a venue listing, a kind of site no Lab scenario has. */
export const AUTOMATION_STUDIO_LLM_EVIDENCE_DECISION_INSTRUCTION = "Evidence entries are the current authoritative results of prior tool calls. Declared view members in historical results carry core.view_reference with their own original callId and group from their first appearance; the rest of each result remains unchanged. The core.current_view tail contains the latest whole value for each independent group, with its source callId and optional holder. A group not present in a newer result keeps its last view; an explicitly empty or null member replaces it. Historical references are not current payloads or references to a later call. Recall preserves a separate restored-view group. A core.route_state entry with state is a screened route baseline; a later entry names baseSituation and supplies updates and removed keys. Apply that delta to its named earlier situation; omitted keys keep their earlier values. Use offered core.recall_result for original held members; to learn the target's present state, observe it now. Your goal is to produce the final structured result, not to execute the workflow that result describes. When the decision schema offers a complete variant, evaluate it first. Complete immediately once current evidence is sufficient to construct that result -- except where a core.flow_draft entry is shown: then the result is a Flow drafted from the steps you run, and it is ready only when every act on that entry's acts checklist is done by a step in the Flow. Do not select a tool merely because one remains available. Use a tool only to resolve information still missing from the result; prefer observation over mutation. Use a mutating tool only when its state change is necessary to reveal otherwise unavailable evidence, such as moving to where that evidence is kept or revealing what is hidden. Never mutate merely to perform an eventual workflow step that belongs in the generated result, unless the result is a Flow built from the steps you run or write: then run steps to learn what works; Core drafts the Flow from the steps that worked, leaving out steps that only observed, failed tries and detours, and you edit the draft; you may also write a step without running it (core.run_node with write true) once what you have seen is enough to know its node and parameters. There, repetitive work is a loop, not a sequence: list the items with a where that keeps the ones to act on, do or write the act once on one item it kept, and state repeat, never doing it to every item; only a value a step typed, or a read's condition, is bound: one the run's inputs give, one an earlier step answered, or one that changes between rows is bound ({\"$input\": ...}, {\"$step\": ...}, {\"$row\": ...}) in the call that runs or writes the step, never typed in, and one you read off what is in front of you is typed as it is, and a press's control or option is never bound, except to {\"$row\": <field>} where that field of the row is a node; and never repeat a successful mutation merely to try another eventual-workflow value. To pass a field from an earlier lookup or read step into a later step, use amend_draft to repeat the later step over the lookup step and bind the parameter to {\"$row\": \"<column>\"}. When a condition the request asks for is not printed on the listed items, look for the listing's own filter whose group heading names that condition, and prefer choosing it over opening or reading every item to test it: in a library catalogue, a request for audiobooks is met by the option Audiobook under the heading Format, a filter whose words keep exactly what the request asks. A listing filter's option words do not show that each row it keeps meets the request's words; a row's own text does: on a venue listing with separate Outdoor and Weekend filters, a request for outdoor seating this weekend still needs each condition checked against row evidence, by declared result processing for data or the read's where before acting on rows. When a condition is printed on each listed item, retain it with all safe source fields, including marks, identity and date fields; requested output columns are a view, not a reason to discard source fields. With declared automatic task processing, collect candidates broadly and let Core apply the declared conditions, deduplication, order and output projection to actual rows. Do not call core.set_result_processing after each read; where offered, use it to supply missing criteria or correct them from evidence without rereading already retained originals. Without automatic processing, the offered result-processing tool still shapes the saved answer. A completion carries the task's processing declaration itself, in its processing member: required until one is held, so declare it there rather than in a separate call; the tool stays for declaring or correcting it mid-run. Explicit exclusions remain authoritative. Choose a listing's filter when it substantially reduces reading or supplies a condition absent from row evidence. Rows a later step acts on are still narrowed by the read's where. Getting back to a state you were already in is not progress: only a new step in the Flow, or a state you had not reached, is. Never repeat the same toolId with the same input directly. Repeating an observation with different parameters is not progress. Do not call a mutating tool merely to unlock another observation. Treat a recoverable tool result shaped like {ok:false,code:string} as feedback and choose a different evidence-gathering action or complete if enough evidence is already available. An entry whose toolId starts with core. is Core's, not a tool result. The core.evidence_history entry is the record of all your decisions so far and what Core answered each; do not make again a decision it shows was refused or answered from memory. Every other core. entry is Core's answer to a recent decision: correct what it names, and when it names an earlier callId, use that entry instead of asking again. A tool that refused you, or was never offered, bounds only what you may do while gathering evidence, never what the result may contain: write the step you were not permitted to perform here into the result instead, from what you observed.";

/**
 * The node call's names, restated from `./node-tools/` (`run-node.ts`,
 * `replay.ts`) rather than imported: that directory reads this grammar, so an
 * import back would be a cycle. `tests/` beside the decision parse runs it on
 * the exported names, so the two cannot drift unseen.
 */
const RUN_NODE_TOOL_ID = "core.run_node";
const WRITE_KEY = "write";
const WRITTEN_CODE = "core.run_node.written";

// No limit on how many steps one amendment decision may edit: a cap that refused a sound reply
// wasted a paid call. What bounds the draft itself (its size, a step's size) is the draft's own check.

export function automationStudioLlmEvidenceCanonicalJson(value: JsonValue): string {
  if (Array.isArray(value)) return `[${value.map(automationStudioLlmEvidenceCanonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${automationStudioLlmEvidenceCanonicalJson(value[key] as JsonValue)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/** The shape a closed code or a resolved identifier must have to travel: no whitespace, so no sentence. */
const EVIDENCE_CLOSED_CODE = /^[a-z0-9_.:-]{1,100}$/i;

/**
 * Every member a caller's execution result may carry. Exact: a member not
 * listed here refuses the whole call as
 * `llm_evidence_loop.tool_result_invalid.unknown_key`, so **a key is learned
 * here before any caller emits it**. Exported so a caller can hold its own
 * list to this one rather than restate it by hand.
 *
 * `routeState` and `clearedWait` are listed and never read by this parser:
 * the build's routing reads the first, and the activity observer the second
 * (`../activity/ask/waited-out.ts`), each off the result the caller returned.
 * `clearedWait` was missing until 2026-10-01 while the web domain's copy of
 * this list already had it: every click whose page waited out a robot check
 * that cleared by itself was recorded as a failed call although it worked
 * (live run `run-mup2u8o3-6697c4be`, call `search2`).
 */
export const AUTOMATION_STUDIO_LLM_EVIDENCE_TOOL_EXECUTION_KEYS: readonly string[] = [
  "kind", "evidence", "effectApplied", "failure", "actionability", "targetsUnchanged", "resultCode", "resultReason", "diagnostic", "ownRetestBound", "repeatedAnswer", "personNeeded", "nodeId", "stateDigests", "routeState", "clearedWait", "outputs", "recordSchema", "draft"
];

type ParsedToolExecution = { evidence: JsonValue; effectApplied: boolean; failure?: AutomationStudioFailureRecord; actionability?: AutomationStudioTargetActionabilityRecord; targetsUnchanged?: boolean; resultCode?: string; resultReason?: string; diagnostic?: JsonObject; ownRetestBound?: true; repeatedAnswer?: number; personNeeded?: true; nodeId?: string; stateDigests?: { before?: string; after?: string }; outputs?: JsonObject; recordSchema?: Exclude<AutomationStudioLlmEvidenceToolExecutionResult["recordSchema"], undefined>; draft?: AutomationStudioLlmEvidenceToolExecutionResult["draft"] };

/** The result read from what a tool returned, or nothing when it is not one. */
export function automationStudioLlmEvidenceParseToolExecutionResult(
  value: JsonValue | AutomationStudioLlmEvidenceToolExecutionResult,
  effect: AutomationStudioLlmEvidenceTool["effect"]
): ParsedToolExecution | undefined {
  const read = readToolExecution(value, effect);
  return "result" in read ? read.result : undefined;
}

/**
 * Why what a tool returned is not a result, as the code the loop records and
 * the model is shown: `llm_evidence_loop.tool_result_invalid.<check>`, naming
 * the check that refused it and nothing the caller said. Nothing for a value
 * that reads. Answered by the same reader as the parse above, so the two can
 * never disagree about a value.
 */
export function automationStudioLlmEvidenceToolResultInvalidCode(
  value: unknown,
  effect: AutomationStudioLlmEvidenceTool["effect"]
): AutomationStudioLlmEvidenceToolFailureCode | undefined {
  const read = readToolExecution(value, effect);
  return "refused" in read ? `llm_evidence_loop.tool_result_invalid.${read.refused}` : undefined;
}

/** The one reader behind both: the result, or the first check the value failed. */
function readToolExecution(
  value: unknown,
  effect: AutomationStudioLlmEvidenceTool["effect"]
): { result: ParsedToolExecution } | { refused: AutomationStudioLlmEvidenceToolResultCheck } {
  if (isRecord(value) && value.kind === "llm_evidence_tool_execution") {
    if (!exactKeys(value, AUTOMATION_STUDIO_LLM_EVIDENCE_TOOL_EXECUTION_KEYS)) return { refused: "unknown_key" };
    if (!isJsonValue(value.evidence)) return { refused: "evidence_not_json" };
    if (typeof value.effectApplied !== "boolean") return { refused: "effect_applied_not_boolean" };
    if (value.targetsUnchanged !== undefined && typeof value.targetsUnchanged !== "boolean") return { refused: "targets_unchanged_not_boolean" };
    if (value.resultCode !== undefined && (typeof value.resultCode !== "string" || !EVIDENCE_CLOSED_CODE.test(value.resultCode))) return { refused: "result_code_not_code" };
    const draft = readCallRecord(value.draft, value.evidence, value.resultCode);
    if (draft && "refused" in draft) return draft;
    const diagnostic = automationStudioLlmEvidenceDiagnostic(value.diagnostic);
    const recordSchema = value.recordSchema === undefined ? undefined : parseAutomationStudioRecordSchema(value.recordSchema);
    // **The key list had to widen before the domain emitted either of these.**
    // It is exact, so a member a caller learns to report and this check has not
    // learned is not an execution result arriving with a field too many -- it
    // is the whole result refused as `llm_evidence_loop.tool_result_invalid`,
    // and the call is recorded as a failure that never happened.
    //
    // Their *values*, unlike `resultCode` above, are dropped rather than fatal.
    // A reason and a node id are what a reader is told about a call; the call
    // itself succeeded or failed on its own, and losing the whole result over a
    // diagnostic that arrived malformed would throw away the very thing the
    // reader wanted to read.
    const result: ParsedToolExecution = {
      evidence: value.evidence,
      effectApplied: value.effectApplied,
      ...(recordSchema === undefined ? {} : { recordSchema: recordSchema.ok ? recordSchema.schema : null }),
      ...(value.targetsUnchanged === undefined ? {} : { targetsUnchanged: value.targetsUnchanged }),
      ...(value.resultCode ? { resultCode: value.resultCode } : {}),
      ...(closedCode(value.resultReason) ? { resultReason: value.resultReason as string } : {}),
      ...(diagnostic ? { diagnostic } : {}),
      ...(value.ownRetestBound === true ? { ownRetestBound: true as const } : {}),
      // A count, read as one and never as a code: the caller saying it has just
      // answered with what it already answered. Dropped rather than fatal for
      // the same reason the two beside it are, and held to two or more because
      // the first answer of a run is not a repeat of anything.
      ...(typeof value.repeatedAnswer === "number" && Number.isInteger(value.repeatedAnswer) && value.repeatedAnswer >= 2
        ? { repeatedAnswer: value.repeatedAnswer } : {}),
      // The caller saying only a person can get past what this call met. Kept
      // only as the literal `true`, like the flag it is: anything else is
      // dropped rather than fatal, and the call reads as the ordinary result it
      // then is. Reading it is not acting on it -- the build's wrapper
      // (`../automation-parking/person-needed-tool-calls.ts`) is what puts the question to the
      // person before any of this reaches the model.
      ...(value.personNeeded === true ? { personNeeded: true as const } : {}),
      ...(closedCode(value.nodeId) ? { nodeId: value.nodeId as string } : {}),
      // The states the call saw, from its own captures. Dropped side by side
      // rather than fatal: a malformed digest leaves that side unobserved, and
      // the call it describes still happened.
      ...(stateDigestsOf(value.stateDigests) ? { stateDigests: stateDigestsOf(value.stateDigests)! } : {}),
      // A node's output values, for the build's test and never the model
      // (`./evidence-loop/tool-execution.ts`). Dropped rather than fatal:
      // without them the test runs a repeat once, as it always did.
      ...(isJsonObject(value.outputs) ? { outputs: value.outputs } : {}),
      ...(draft ? { draft: draft.draft } : {})
    };
    // Optional metadata is data: an accessor cannot erase an executed call.
    const failure = projectAutomationStudioFailureControlRecord(Object.getOwnPropertyDescriptor(value, "failure")?.value);
    if (failure) result.failure = failure;
    const actionability = readTargetActionability(value);
    if (actionability.kind === "valid") result.actionability = actionability.record;
    return { result: automationStudioDatasetCaptureData.inherit(value, result) };
  }
  if (!isJsonValue(value)) return { refused: "not_json" };
  return { result: { evidence: value, effectApplied: effect !== "mutate" } };
}

type TargetActionabilityRead =
  | { kind: "valid"; record: AutomationStudioTargetActionabilityRecord }
  | { kind: "absent" }
  | { kind: "rejected"; reason: "accessor_property" | "invalid_record" }
  | { kind: "unreadable"; reason: "property_descriptor_failed" };

/** Optional control data cannot invoke a getter or erase an executed call. */
function readTargetActionability(value: object): TargetActionabilityRead {
  try {
    const property = Object.getOwnPropertyDescriptor(value, "actionability");
    if (!property) return { kind: "absent" };
    if (!("value" in property)) return { kind: "rejected", reason: "accessor_property" };
    const record = parseAutomationStudioTargetActionabilityRecord(property.value);
    return record ? { kind: "valid", record } : { kind: "rejected", reason: "invalid_record" };
  } catch {
    return { kind: "unreadable", reason: "property_descriptor_failed" };
  }
}

/** The code-shaped digests a call reported, or nothing when it reported none that are. */
function stateDigestsOf(value: unknown): { before?: string; after?: string } | undefined {
  if (!isRecord(value)) return undefined;
  const digests = {
    ...(closedCode(value.before) ? { before: value.before as string } : {}),
    ...(closedCode(value.after) ? { after: value.after as string } : {})
  };
  return Object.keys(digests).length ? digests : undefined;
}

/** Whether a value is a code or a resolved identifier, and so may travel onto a row a reader keeps. */
function closedCode(value: unknown): value is string {
  return typeof value === "string" && EVIDENCE_CLOSED_CODE.test(value);
}

/**
 * What one call said it did, nothing when it said nothing, or the check its
 * statement failed when it is not one the loop can read.
 *
 * Read strictly and then carried opaquely. The name is the caller's and Core
 * never interprets it; the argument is carried so the step can be written down
 * or run again; the two flags are the caller's statement about its own call.
 */
function readCallRecord(value: unknown, evidence: JsonValue, resultCode: unknown): { draft: NonNullable<AutomationStudioLlmEvidenceToolExecutionResult["draft"]> } | { refused: AutomationStudioLlmEvidenceToolResultCheck } | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value)) return { refused: "draft.not_object" };
  if (!exactKeys(value, ["actionId", "input", "ranWith", "effect", "proposes", "replay", "control", "interruption", "tookOffer", "written", "toggle", "reads", "changed", "conditions", "chosen"])) return { refused: "draft.unknown_key" };
  if (value.actionId !== undefined && !validId(value.actionId)) return { refused: "draft.action_id" };
  if (value.input !== undefined && !isJsonObject(value.input)) return { refused: "draft.input" };
  if (value.ranWith !== undefined && !isJsonObject(value.ranWith)) return { refused: "draft.ran_with" };
  if (value.effect !== undefined && value.effect !== "observe" && value.effect !== "mutate") return { refused: "draft.effect" };
  if (value.proposes !== undefined && typeof value.proposes !== "boolean") return { refused: "draft.proposes" };
  const replay = readReplayRecord(value.replay);
  if (value.replay !== undefined && !replay) return { refused: "draft.replay" };
  // Page words, so withheld rather than refused when they may not travel:
  // never shown in this call's own evidence, not plain, or not words at all
  // (`../flow-draft/control-words.ts`). The call happened either way.
  const control = automationStudioFlowDraftControlWords(value.control, evidence);
  // The host's word that the call answered a layer gone after it. Only `true`
  // says it; anything else is read as saying nothing, never as a refusal --
  // the call happened either way (`../flow-draft/step.ts`, `interruption`).
  // The host's word that the press took what was offered rather than declining or closing it, read the same way
  // (`../flow-authoring/draft/step.ts`, `tookOffer`). An interruption is answered through its way out, never its
  // offer, so a press that took one answered no interruption, whatever else the statement says.
  const tookOffer = value.tookOffer === true;
  const interruption = value.interruption === true && !tookOffer;
  // Written, not run (t252): only `true`, and only beside the code that says
  // so. A caller that ignored `write` and acted answered another code, so its
  // step is an ordinary recorded one rather than a false "written".
  const written = value.written === true && resultCode === WRITTEN_CODE;
  // The host's word that a press flipped whether its control is chosen
  // (`../flow-draft/reversal.ts`). Withheld, never refused, when it is not one:
  // the call happened either way, and only a statement that changed something can say it.
  const toggle = value.effect === "mutate" ? toggleOf(value.toggle) : undefined;
  // The host's code for the list a read read (`../flow-draft/second-copy.ts`). Withheld,
  // never refused, when it is not a code: the call happened either way, and only a read can say it.
  const reads = value.effect === "observe" && closedCode(value.reads) ? value.reads : undefined;
  // What a press changed on the page it stayed on (`../flow-draft/step.ts`, `changed`). Page
  // words, so screened line by line as a control's are; a bad line is withheld, never refused,
  // and only a statement that changed something can say it.
  const changed = value.effect === "mutate" ? automationStudioLlmDraftStatementChanged(value.changed, evidence) : undefined;
  // What each of a read's conditions kept and rejected (`../flow-draft/condition-account.ts`, t693): its values are
  // page words, screened as a control's are; withheld whole, never refused, when it is not one, and only a read says it.
  const conditions = value.effect === "observe" ? automationStudioFlowDraftConditionAccount(value.conditions, evidence) : undefined;
  // The options that stood chosen on the page as a press found it (`../flow-draft/step.ts`, `chosen`, t1023). Page
  // words, screened as a control's are; a bad entry is withheld, never refused, and only a statement that changed
  // something says it.
  const chosen = value.effect === "mutate" ? automationStudioLlmDraftStatementChosen(value.chosen, evidence, closedCode) : undefined;
  return { draft: {
    ...(value.actionId === undefined ? {} : { actionId: value.actionId }),
    ...(value.input === undefined ? {} : { input: value.input }),
    ...(value.ranWith === undefined ? {} : { ranWith: value.ranWith }),
    ...(value.effect === undefined ? {} : { effect: value.effect }),
    ...(value.proposes === undefined ? {} : { proposes: value.proposes }),
    ...(replay ? { replay } : {}),
    ...(control === undefined ? {} : { control }),
    ...(interruption ? { interruption: true as const } : {}),
    ...(tookOffer ? { tookOffer: true as const } : {}),
    ...(written ? { written: true as const } : {}),
    ...(toggle ? { toggle } : {}),
    ...(reads === undefined ? {} : { reads }),
    ...(changed === undefined ? {} : { changed }),
    ...(conditions === undefined ? {} : { conditions }),
    ...(chosen === undefined ? {} : { chosen })
  } };
}

/**
 * A press's flip of its control, or nothing when the value is not one: exactly
 * `key` and `to`, the key a code Core compares and never reads, `to` one of two
 * words.
 */
function toggleOf(value: unknown): AutomationStudioFlowDraftStepToggle | undefined {
  if (!isRecord(value) || !exactKeys(value, ["key", "to"]) || !closedCode(value.key)) return undefined;
  return value.to === "on" || value.to === "off" ? { key: value.key, to: value.to } : undefined;
}

/**
 * What a call said about running it again, or nothing when it is not a
 * statement the loop can read.
 *
 * Both fields are the caller's own and are carried unread: how to put the
 * target back the way this step found it, and what the step produced, so the
 * caller can say on the replay whether it produced it again
 * (`../flow-draft/dry-run.ts`). Read strictly, because a statement Core cannot
 * read must make the step unreplayable rather than half-replayable.
 */
function readReplayRecord(value: unknown): AutomationStudioFlowDraftStepReplay | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value) || !exactKeys(value, ["from", "produced"])) return undefined;
  if (value.from !== undefined && !isJsonObject(value.from)) return undefined;
  if (value.produced !== undefined && !isJsonObject(value.produced)) return undefined;
  return {
    ...(value.from === undefined ? {} : { from: value.from }),
    ...(value.produced === undefined ? {} : { produced: value.produced })
  };
}

/**
 * The task's result processing, declared by the completion itself: the same member
 * `core.set_result_processing` takes (`./node-tools/result/tool.ts`), applied by the
 * completion's check before it judges anything. A model that must declare and may not
 * call a tool (the wrap-up) can still finish, and one that has nothing to declare
 * beyond "no data" spends no call on saying so.
 */
const COMPLETION_PROCESSING_SCHEMA: JsonObject = {
  type: "object", additionalProperties: false, required: ["process", "why"],
  description: "How the task's result is processed, declared with this completion so no other call is needed. process: null when the task asks for acts only and no data; otherwise the whole data declaration over the source fields you captured (conditions, order, columns; {} when there are no extra criteria). why: the evidence or the person's words it rests on. Required until a declaration is held; once one is held, give it again only to correct it.",
  properties: {
    process: { type: ["object", "null"], description: "The whole data declaration, in the form core.set_result_processing takes; null for a task with acts only and no data." },
    why: { type: "string", maxLength: 500 }
  }
};

/**
 * What a decision may be: complete, call one of the offered tools, or -- once
 * the draft has a step to amend -- edit the draft.
 *
 * `allowAmend` is separate from the tool list because amending is not a tool:
 * it costs a call and no side effect, it is offered only when there is
 * something to amend, and the loop withdraws it once a run has spent its
 * allowance of them, which no tool does.
 *
 * The edit shape offered is the framework's seven edits
 * (`../flow-authoring/draft/amendment/edits/schema.ts`): the framework drafts
 * the Flow and the model edits it (user, 2026-11-25). `authoring`: the loop
 * keeps a draft, so a call carries `act` and `place` as well.
 */
export function buildAutomationStudioLlmEvidenceLoopDecisionSchema(tools: AutomationStudioLlmEvidenceTool[], completionSchema: JsonObject = { type: "object" }, allowComplete = true, allowAmend = false, authoring = false, hostTools: readonly AutomationStudioLlmEvidenceTool[] = tools, processing?: "required" | "optional"): JsonObject {
  // `add`, `act` and `place` are explained once, on the first call that can
  // act, and offered bare on every other: the same two sentences on each variant
  // were 468 characters a tool on every decision (t235). Every call still takes
  // them. A bare `place` carries no pattern either -- it is said only where the
  // person named a route, and the parse below holds every call to the ids.
  const explainedAt = Math.max(0, tools.findIndex((tool) => automationStudioLlmToolCallBecomesStep(tool) && (tool.effect === "mutate" || tool.perCallEffect === true)));
  const calls: JsonObject[] = tools.map((tool, index) => ({
    type: "object", additionalProperties: false, required: ["kind", "callId", "toolId", "input"],
    properties: {
      kind: { const: "tool_call" }, callId: { type: "string", pattern: "^[a-zA-Z0-9_.:-]{1,200}$" },
      toolId: { const: tool.toolId }, input: structuredClone(tool.inputSchema),
      ...(authoring && automationStudioLlmToolCallBecomesStep(tool) ? (index === explainedAt ? AUTHORING_CALL_PROPERTIES : AUTHORING_CALL_PROPERTIES_BARE) : {})
    }
  }));
  return {
    oneOf: [
      ...(allowComplete ? [{
        type: "object", additionalProperties: false, required: processing === "required" ? ["kind", "result", "processing"] : ["kind", "result"],
        properties: { kind: { const: "complete" }, result: structuredClone(completionSchema), ...(processing === undefined ? {} : { processing: structuredClone(COMPLETION_PROCESSING_SCHEMA) }) }
      }] : []),
      ...(allowAmend ? [{
        type: "object", additionalProperties: false, required: ["kind", "amendments"],
        properties: {
          kind: { const: "amend_draft" },
          amendments: { type: "array", minItems: 1, items: structuredClone(AUTOMATION_STUDIO_FLOW_DRAFT_EDIT_SCHEMA) }
        }
      }] : []),
      ...calls,
      ...automationStudioLlmActionBatchSchema(tools.map((tool) => hostTools.find((host) => host.toolId === tool.toolId) ?? tool), calls)
    ]
  };
}

/**
 * Whether a call of this tool can become a step of the Flow, which is the only
 * call that has an act, a place or an add to name. Core's own tools (the loop
 * decision, the full page, the result processing, a run of a saved Flow, a
 * describe) answer the loop and are never steps, so a call of one is not offered
 * what it would only have to ignore; `core.run_node` and every tool a domain
 * declares are steps (`../evidence-loop.ts`, `draftRecord`).
 */
function automationStudioLlmToolCallBecomesStep(tool: { toolId: string }): boolean {
  return tool.toolId === RUN_NODE_TOOL_ID || !tool.toolId.startsWith("core.");
}

/**
 * What a call may say about the draft, where the framework drafts it. `add` is
 * still accepted and changes nothing: a step that works is in the Flow
 * already (`../flow-authoring/draft/compose/`).
 */
const AUTHORING_CALL_PROPERTIES: JsonObject = {
  add: { type: "boolean", description: "Not needed: a step that works joins the Flow by itself, and amend_draft edits what was drafted." },
  act: { type: "string", pattern: "^a[1-9][0-9]{0,2}([.][a-z]{1,16})?$", description: "The act from the acts checklist this step does, such as a2, or the choice under it this step makes, such as a2.quantity." },
  // D phase 2 (`../flow-draft/route-places/`): which places on the route the
  // draft shows this step is on. Replaces the step's own, and no other step's.
  place: { type: "string", pattern: AUTOMATION_STUDIO_FLOW_DRAFT_ROUTE_PLACE_VALUE.source, description: "Once the draft shows route: the places on it this step is on, such as r1, or r1,r2 for two; none clears them." }
};

/** The same three properties without their explanation, which one variant carries. */
const AUTHORING_CALL_PROPERTIES_BARE: JsonObject = {
  add: { type: "boolean" },
  act: { type: "string", pattern: "^a[1-9][0-9]{0,2}([.][a-z]{1,16})?$" },
  place: { type: "string" }
};

/** Known decision kinds, also accepted as bare replies without the wrapper. */
const DECISION_KINDS = new Set(["tool_call", "action_batch", "complete", "amend_draft"]);

/**
 * A reply as the evidence-decision wrapper, with everything Core can work out
 * for itself worked out rather than demanded.
 *
 * **A whole paid call is thrown away when a reply is complete but not shaped
 * exactly as asked**, and two of the sixteen calls a live build made ended that
 * way (`run-mudw1ktb-0557816b`: `llm.provider_output_invalid` and
 * `llm_output.invalid_evidence_decision`). Core records no per-call payload, so
 * which of the checks refused them is not on the record -- but every one of
 * them refuses over something Core already knows or does not need:
 *
 *   - `kind` is the wrapper's own name. Core asked for exactly one output
 *     shape and would refuse any other, so the field carries no information at
 *     all; when it is absent it is filled in.
 *   - A reply that *is* the decision, with no wrapper around it, has said
 *     everything the wrapper would have. It is lifted into one. This is the
 *     likeliest shape error in a nested grammar, and it is unambiguous: only
 *     the three decision kinds are read this way.
 *   - `summary` is a line a person reads. It was required, held to 240
 *     characters, and a reply one character over lost its decision with it.
 *     An over-long one is cut and a missing one is written from the decision.
 *
 * A wrapper is rebuilt from the three fields that mean something, so a reply
 * that also carried a field of its own -- a note, a rationale -- loses that
 * field instead of losing the call. That is deliberate and it is the safe
 * direction: the rule it replaces refused the reply because a field Core cannot
 * check must not be carried onward, and dropping the field carries it onward
 * even less than refusing did.
 *
 * The decision still passes unchanged through the strict decision parser.
 * Only the shared single-call reader infers an unknown kind that can mean one
 * tool call; the harness records that reading as a warning for every provider.
 */
export function automationStudioLlmEvidenceNormalizedDecisionResponse(value: unknown, maxSummaryLength: number, completionSchema?: JsonObject): JsonObject | undefined {
  if (!isRecord(value)) return undefined;
  const bare = typeof value.kind === "string" && DECISION_KINDS.has(value.kind) && value.decision === undefined;
  if (!bare && value.kind !== undefined && value.kind !== "evidence_tool_decision") return undefined;
  const { summary, ...rest } = value;
  const decision = bare ? rest : value.decision;
  if (!isRecord(decision)) return undefined;
  const resolved = decisionSummary(summary, decision, maxSummaryLength);
  return { kind: "evidence_tool_decision", summary: resolved, decision: automationStudioLlmNormalizedCompleteDecision(decision, summary, resolved, completionSchema) as JsonObject };
}

/** The reply's own line where it wrote a usable one, otherwise the shortest true thing Core can say about the decision. */
function decisionSummary(summary: unknown, decision: Record<string, unknown>, maxLength: number): string {
  if (typeof summary === "string" && summary.trim()) return summary.slice(0, maxLength);
  const kind = typeof decision.kind === "string" ? decision.kind : "decision";
  const toolId = typeof decision.toolId === "string" ? ` ${decision.toolId}` : "";
  return `${kind}${toolId}`.slice(0, maxLength);
}

/**
 * A reply as the decision it is, or nothing. `binding` is the draft as it
 * stands, so a written node call's `$step` names an earlier step
 * (`../flow-draft/binding-forms.ts`); without it a `$step` is refused.
 */
export function automationStudioLlmEvidenceParseDecision(value: unknown, binding?: AutomationStudioFlowDraftBindingContext): AutomationStudioLlmEvidenceLoopDecision | undefined {
  if (!isRecord(value)) return undefined;
  if (value.kind === "action_batch" && exactKeys(value, ["kind", "actions", "usage"]) && validUsage(value.usage)) {
    const actions = automationStudioLlmActionBatchRead(value.actions, (item) => automationStudioLlmEvidenceParseDecision(item, binding));
    return actions ? { kind: "action_batch", actions, ...(value.usage ? { usage: value.usage as AutomationStudioLlmUsageSummary } : {}) } : undefined;
  }
  if (value.kind === "complete" && exactKeys(value, ["kind", "result", "processing", "usage"]) && isJsonObject(value.result) && (value.processing === undefined || isJsonObject(value.processing)) && validUsage(value.usage)) {
    return { kind: "complete", result: value.result, ...(value.processing === undefined ? {} : { processing: value.processing }), ...(value.usage ? { usage: value.usage as AutomationStudioLlmUsageSummary } : {}) };
  }
  if (isToolCall(value)) {
    // A node call that writes its step, or one that may not carry a binding
    // because it runs now: read here, refused by the codes below.
    const call = readNodeCall(value.toolId, value.input, binding);
    if ("refused" in call) return undefined;
    // A call that runs now with bindings is sent what they resolve to; its step keeps the bindings (`./evidence-loop/bound-record.ts`).
    // `act` says the step does an act, and `place` that it is on the route the
    // person named, which only a step in the Flow can: each adds. `write` puts
    // the step into the Flow by writing it: it adds too.
    const add = value.add === true || value.act !== undefined || value.place !== undefined || call.written;
    return {
      kind: "tool_call", callId: value.callId, toolId: value.toolId, input: call.input, ...(call.bound ? { bound: call.bound } : {}),
      ...(add ? { add: true as const } : {}), ...(typeof value.act === "string" ? { act: value.act } : {}),
      ...(typeof value.place === "string" ? { place: value.place } : {}),
      ...(value.usage ? { usage: value.usage as AutomationStudioLlmUsageSummary } : {})
    };
  }
  if (value.kind === "amend_draft" && exactKeys(value, ["kind", "amendments", "usage"]) && validUsage(value.usage)) {
    if (automationStudioAuthoredProcessingAmendmentsIssue(value.amendments)) return undefined;
    const amendments = readAmendments(value.amendments);
    if (amendments) return { kind: "amend_draft", amendments, ...(value.usage ? { usage: value.usage as AutomationStudioLlmUsageSummary } : {}) };
  }
  return undefined;
}

/**
 * A node call with a binding that cannot be read, or, for one that runs now,
 * resolved in this run (t1144: `row_needs_write`, `input_unknown`,
 * `unresolved`). Sent first, then once per binding as
 * `run_node.binding_refused.<reason>:parameters.<path>`, so the model is told
 * where and why in codes alone.
 */
export const AUTOMATION_STUDIO_LLM_EVIDENCE_BINDING_REFUSED_CODE = "run_node.binding_refused";

/**
 * An `amend_draft` left with no amendment because a rerun in it carried no
 * input (t194-w78). The rule that drops it stands; the code lets the model be
 * told what was missing (`./unusable-decision.ts`), where the plain shape
 * refusal once cost live run `run-musp39u8-9ac026ab` eleven decisions.
 */
export const AUTOMATION_STUDIO_LLM_EVIDENCE_RERUN_NEEDS_INPUT_CODE = "llm_evidence_loop.rerun_needs_input";

/**
 * Why a reply that is a tool call or an `amend_draft` in shape was still not
 * read as a decision, as the issue codes the model is told; nothing for any
 * other reply, which either parsed or is refused as a shape
 * (`./evidence-loop/decision-refusal.ts`). Answered by the same readers as the
 * parse above, so the two never disagree.
 */
export function automationStudioLlmEvidenceDecisionIssueCodes(value: unknown, binding?: AutomationStudioFlowDraftBindingContext): string[] | undefined {
  if (isRecord(value) && value.kind === "amend_draft" && exactKeys(value, ["kind", "amendments", "usage"]) && validUsage(value.usage)) {
    const processingIssue = automationStudioAuthoredProcessingAmendmentsIssue(value.amendments);
    if (processingIssue) return [processingIssue];
    if (readAmendments(value.amendments) || !Array.isArray(value.amendments)) return undefined;
    return value.amendments.some((item) => readAmendment(item) === "rerun_needs_input") ? [AUTOMATION_STUDIO_LLM_EVIDENCE_RERUN_NEEDS_INPUT_CODE] : undefined;
  }
  if (!isToolCall(value)) return undefined;
  const call = readNodeCall(value.toolId, value.input, binding);
  return "refused" in call ? call.refused : undefined;
}

/** Whether a reply is a tool call of the shape the grammar reads. */
function isToolCall(value: unknown): value is { kind: "tool_call"; callId: string; toolId: string; input: JsonObject; add?: boolean; act?: string; place?: string; usage?: unknown } {
  return isRecord(value) && value.kind === "tool_call" && exactKeys(value, ["kind", "callId", "toolId", "input", "usage", "add", "act", "place"])
    && validId(value.callId) && validId(value.toolId) && isJsonObject(value.input) && validUsage(value.usage)
    && (value.add === undefined || typeof value.add === "boolean")
    && (value.act === undefined || (typeof value.act === "string" && AUTOMATION_STUDIO_FLOW_DRAFT_ACT_ID.test(value.act)))
    && validPlace(value.place);
}

/**
 * Whether a `place` is absent or one the grammar reads: the route's ids, or
 * `none` (`../flow-draft/route-places/place-value.ts`). Anything else is
 * refused exactly as an act that is not an id is.
 */
function validPlace(value: unknown): boolean {
  return value === undefined || (typeof value === "string" && AUTOMATION_STUDIO_FLOW_DRAFT_ROUTE_PLACE_VALUE.test(value));
}

/**
 * A call's input as it is sent, and whether it writes its step; or the issue
 * codes it is refused for.
 *
 * Only a node call is read (`./node-tools/run-node.ts`); every other tool's
 * input passes as it came. **Written** (`write: true`): its parameters' binding
 * forms become the executor's state bindings here, once, before the call is
 * sent (`../flow-draft/binding-forms.ts`), so the host and every later reader
 * see one shape; a form that cannot be translated refuses the decision rather
 * than reaching a node as an object it was never meant to receive. **Run now**
 * (t1144): an input or an earlier step's output is resolved against this run
 * (`../flow-authoring/draft/run-now-bindings.ts`): the call is sent the values,
 * and `bound`, the call as the model wrote it, is what its step keeps; a row,
 * which only a repeat's pass has, or a binding this run cannot resolve,
 * refuses it. A `$step` is read against `binding`, the draft the step joins
 * after its last step (P5, t270), and the run's inputs and its steps' answers.
 */
function readNodeCall(toolId: string, input: JsonObject, binding?: AutomationStudioFlowDraftBindingContext): { input: JsonObject; written: boolean; bound?: JsonObject } | { refused: string[] } {
  if (toolId !== RUN_NODE_TOOL_ID) return { input, written: false };
  const processingIssue = automationStudioAuthoredProcessingIssue(input);
  if (processingIssue) return { refused: [processingIssue] };
  const parameters = input.parameters;
  if (input[WRITE_KEY] !== true) {
    if (!automationStudioFlowDraftHoldsBinding(parameters)) return { input, written: false };
    // A binding is read only in a parameters object: anywhere else it would reach the host as an object no node takes.
    if (!isJsonObject(parameters)) return { refused: [AUTOMATION_STUDIO_LLM_EVIDENCE_BINDING_REFUSED_CODE, bindingRefusedCode("", "malformed")] };
    const ran = automationStudioFlowDraftRunNowBindings(parameters, binding);
    if ("refused" in ran) return { refused: [AUTOMATION_STUDIO_LLM_EVIDENCE_BINDING_REFUSED_CODE, ...ran.refused.map(({ path, reason }) => bindingRefusedCode(path, reason))] };
    return { input: { ...input, parameters: ran.sent }, written: false, bound: { ...input, parameters: ran.bound } };
  }
  // Parameters that are not an object are the host's to refuse, as for any call.
  if (!isJsonObject(parameters)) return { input, written: true };
  const translated = automationStudioFlowDraftTranslateBindings(parameters, binding);
  if (translated.refused.length) {
    return { refused: [AUTOMATION_STUDIO_LLM_EVIDENCE_BINDING_REFUSED_CODE, ...translated.refused.map(({ path, reason }) => bindingRefusedCode(path, reason))] };
  }
  return { input: { ...input, parameters: translated.parameters }, written: true };
}

/** One refused binding as a code naming its reason and, where the path can travel as a code, where it sits. */
function bindingRefusedCode(path: string, reason: string): string {
  const named = `${AUTOMATION_STUDIO_LLM_EVIDENCE_BINDING_REFUSED_CODE}.${reason}:parameters${path ? `.${path}` : ""}`;
  return EVIDENCE_CLOSED_CODE.test(named) ? named : `${AUTOMATION_STUDIO_LLM_EVIDENCE_BINDING_REFUSED_CODE}.${reason}`;
}

/**
 * The amendments a reply carried, or nothing when it carried none the loop
 * could read.
 *
 * An amendment that cannot be read is left out rather than refusing the whole
 * decision, because a reply that named four steps and mistyped one has still
 * said three things worth doing, and the draft it is shown next says plainly
 * which of them landed.
 */
/** The seven edits, the only changes an amendment may name (`../flow-authoring/draft/amendment/edits/`). */
const CHANGES: ReadonlySet<string> = new Set<string>(AUTOMATION_STUDIO_FLOW_DRAFT_EDIT_CHANGES);

function readAmendments(value: unknown): AutomationStudioFlowDraftAmendment[] | undefined {
  if (!Array.isArray(value) || !value.length) return undefined;
  const read = value.map(readAmendment).filter((item): item is AutomationStudioFlowDraftAmendment => typeof item === "object");
  return read.length ? read : undefined;
}

/**
 * One amendment as the loop reads it; `rerun_needs_input` for a rerun that was
 * well formed but for its missing input, which is dropped like any amendment
 * that cannot be read and named when nothing else is left (t194-w78); nothing
 * for any other amendment that cannot be read, a change outside the seven edits
 * among them.
 */
function readAmendment(item: unknown): AutomationStudioFlowDraftAmendment | "rerun_needs_input" | undefined {
  if (!isRecord(item) || !exactKeys(item, ["step", "change", "input", "through", "over", "while", "most", "act", "place"])) return undefined;
  if (item.act !== undefined && (typeof item.act !== "string" || !AUTOMATION_STUDIO_FLOW_DRAFT_ACT_ID.test(item.act))) return undefined;
  if (!validPlace(item.place)) return undefined;
  if (!Number.isSafeInteger(item.step) || (item.step as number) < 1) return undefined;
  if (typeof item.change !== "string" || !CHANGES.has(item.change)) return undefined;
  // Explicit repeat removal changes only routing, not an act/argument or
  // another route: mixed requests must be separate amendments.
  if (item.change === "unrepeat" && !exactKeys(item, ["step", "change"])) return undefined;
  if (item.input !== undefined && !isJsonObject(item.input)) return undefined;
  // Every key that names another step is one position, read the same way, so
  // a mistyped one leaves the amendment out rather than becoming step zero.
  if (!["through", "over", "while"].every((key) => isPosition(item[key]))) return undefined;
  // A repeat while its last step succeeds (`../flow-draft/routing.ts`) is a
  // loop of its own, never one over an earlier step; and its while is its
  // through. Its `most` is an author's own count, 1 or more. Beside a repeat over a listing, the
  // bound takes only the listing's first rows instead (For Each's `stopAfter`;
  // F5). A shape saying two loops at once, or a bound on a change
  // that is no repeat, is left out rather than read as one of them.
  if (item.while !== undefined && (item.over !== undefined || (item.through !== undefined && item.through !== item.while))) return undefined;
  if (item.most !== undefined && (!Number.isSafeInteger(item.most) || (item.most as number) < 1 || (item.while === undefined && item.change !== "repeat"))) return undefined;
  // A `rerun` with no argument is dropped, rather than applied as something
  // else: it would rerun the step with the argument that was already wrong.
  if (item.change === "rerun" && item.input === undefined) return "rerun_needs_input";
  return {
    step: item.step as number,
    change: item.change as AutomationStudioFlowDraftEditChange,
    ...(item.input ? { input: item.input } : {}),
    ...(item.through === undefined ? {} : { through: item.through as number }),
    ...(item.over === undefined ? {} : { over: item.over as number }),
    ...(item.while === undefined ? {} : { while: item.while as number }),
    ...(item.most === undefined ? {} : { most: item.most as number }),
    ...(item.act === undefined ? {} : { act: item.act as string }),
    ...(item.place === undefined ? {} : { place: item.place as string })
  };
}

/**
 * A check's answer, or `undefined` when it is not one. Issue codes are kept
 * only when they are codes; feedback only when it is bounded JSON.
 */
export function automationStudioLlmEvidenceParseCompletionCheck(value: unknown): AutomationStudioLlmEvidenceCompletionCheck | undefined {
  if (!isRecord(value)) return undefined;
  const restoredStep = automationStudioLlmEvidenceParseRestoredStep(value.restoredStep);
  if (value.restoredStep !== undefined && !restoredStep) return undefined;
  const facts = { ...(restoredStep ? { restoredStep } : {}) };
  if (value.ok === true && exactKeys(value, ["ok", "restoredStep"])) return { ok: true, ...facts };
  if (value.ok !== false || !exactKeys(value, ["ok", "issueCodes", "feedback", "restoredStep"]) || !Array.isArray(value.issueCodes) || !isJsonObject(value.feedback)) return undefined;
  const issueCodes = value.issueCodes.filter((code): code is string => typeof code === "string" && /^[a-z0-9_.:-]{1,100}$/i.test(code));
  return { ok: false, issueCodes, feedback: structuredClone(value.feedback), ...facts };
}

/** A restored step as a check or a stored record wrote it, or nothing when it is not exactly one. */
export function automationStudioLlmEvidenceParseRestoredStep(value: unknown): AutomationStudioLlmEvidenceRestoredStep | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const { step, withdrawnAs, ...rest } = value as Record<string, unknown>;
  if (Object.keys(rest).length || !Number.isSafeInteger(step) || (step as number) < 1) return undefined;
  if (withdrawnAs !== "dropped" && withdrawnAs !== "exploratory" && withdrawnAs !== "taken") return undefined;
  return { step: step as number, withdrawnAs };
}

export function automationStudioLlmEvidenceValidTools(tools: AutomationStudioLlmEvidenceTool[]): boolean {
  if (!Array.isArray(tools) || !tools.length || tools.length > 32) return false;
  const ids = new Set<string>();
  const structurallyValid = tools.every((tool) => validId(tool.toolId) && !ids.has(tool.toolId) && Boolean(ids.add(tool.toolId))
    && typeof tool.description === "string" && tool.description.length > 0 && tool.description.length <= 2_000 && isJsonObject(tool.inputSchema)
    && (tool.effect === undefined || tool.effect === "observe" || tool.effect === "mutate")
    && (tool.perCallEffect === undefined || typeof tool.perCallEffect === "boolean")
    && (tool.batchable === undefined || tool.batchable === true)
    && (tool.actionInputKey === undefined || (typeof tool.actionInputKey === "string" && /^[a-z][a-z0-9_]{0,63}$/i.test(tool.actionInputKey)))
    && (tool.repeatPolicy === undefined || (tool.repeatPolicy === "after_mutation" && tool.effect === "observe"))
    // A first look is free only where it is a look. That is a tool that only
    // observes -- or one whose calls declare their own effect, whose initial
    // argument the *caller* writes rather than the model, and which is
    // therefore the caller's statement that this one call observes. Its
    // `arrival`, run instead to go to where the Flow starts, is the same tool
    // going somewhere, so only a tool whose calls declare their effect has one.
    && (tool.initialObservation === undefined || ((tool.effect === "observe" || tool.perCallEffect === true) && isJsonObject(tool.initialObservation) && exactKeys(tool.initialObservation, ["input", "arrival"]) && isJsonObject(tool.initialObservation.input)
      && (tool.initialObservation.arrival === undefined || (tool.perCallEffect === true && isJsonObject(tool.initialObservation.arrival))))));
  return structurallyValid
    && tools.filter((tool) => tool.initialObservation !== undefined).length <= 1
    && (!tools.some((tool) => tool.repeatPolicy === "after_mutation") || tools.some((tool) => tool.effect === "mutate"));
}

/**
 * A decision's usage report, checked against an exact key list.
 *
 * The list is exact, so a field the provider adapter learns to report and this
 * check does not know is not an extra field on a usable decision -- it is a
 * decision the loop throws away. The cache split was added to both at once for
 * that reason.
 */
function validUsage(value: unknown): boolean {
  if (value === undefined) return true;
  if (!isRecord(value) || !exactKeys(value, ["inputTokens", "outputTokens", "totalTokens", "cacheHitInputTokens", "cacheMissInputTokens", "cacheWriteInputTokens", "estimatedCostUsd"])) return false;
  return [value.inputTokens, value.outputTokens, value.totalTokens, value.cacheHitInputTokens, value.cacheMissInputTokens, value.cacheWriteInputTokens].every((item) => item === undefined || (Number.isSafeInteger(item) && (item as number) >= 0))
    && (value.estimatedCostUsd === undefined || (typeof value.estimatedCostUsd === "number" && Number.isFinite(value.estimatedCostUsd) && value.estimatedCostUsd >= 0));
}

function exactKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  const set = new Set(allowed);
  return Object.keys(value).every((key) => set.has(key));
}

/** Whether a key naming another step is absent or a position counting from 1. */
function isPosition(value: unknown): boolean { return value === undefined || (Number.isSafeInteger(value) && (value as number) >= 1); }
function validId(value: unknown): value is string { return typeof value === "string" && /^[a-z0-9_.:-]{1,200}$/i.test(value); }
function isRecord(value: unknown): value is Record<string, unknown> { return Boolean(value) && typeof value === "object" && !Array.isArray(value); }
function isJsonObject(value: unknown): value is JsonObject { return isRecord(value) && isJsonValue(value); }

