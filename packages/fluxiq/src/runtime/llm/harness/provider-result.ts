import { AUTOMATION_STUDIO_ACTION_CONSEQUENCES, isAutomationStudioActionConsequence } from "../../action-permission-requests/index.ts";
import { parseAutomationStudioFlowBootstrapPlan, type AutomationStudioFlowBootstrapSizeLimits } from "../../flow-authoring/bootstrap/index.ts";
import type { AutomationStudioLlmDiagnostic } from "../../models/limits/index.ts";
import { AUTOMATION_STUDIO_LLM_ABSOLUTE_MAX_RESPONSE_BYTES } from "../provider-transport/index.ts";
import { AUTOMATION_STUDIO_JSON_MAX_DEPTH, isBoundedString, isFiniteNumber, isJsonObject, isJsonValue, isRecord, validRequestIdentity } from "./json-bounds.ts";
import { validateAutomationStudioLlmOutput } from "./output-validation.ts";
import type { AutomationStudioLlmUsageSummary } from "./provider.ts";
import { AUTOMATION_STUDIO_FACT_CONDITION_OPS } from "../../../engine/automation/lifecycle/index.ts";
import {
  AUTOMATION_STUDIO_LLM_DIAGNOSIS_TEXT_MAX_LENGTH,
  AUTOMATION_STUDIO_RUNTIME_PATCH_HANDLER_BOUNDS as BOUNDS,
  AUTOMATION_STUDIO_RUNTIME_PATCH_MAX_STEPS,
  AUTOMATION_STUDIO_RUNTIME_PATCH_STEP_MAX_SERIALIZED_LENGTH,
  isAutomationStudioModelAuthoredTargetOverrideTarget,
  isAutomationStudioNoRepairReason,
  stripAutomationStudioLlmResponseMetadata,
  type AutomationStudioLlmStructuredResponse
} from "./structured-response.ts";
import type { AutomationStudioLlmHarnessInput, AutomationStudioLlmTaskRequest } from "./task-request.ts";
import { AUTOMATION_STUDIO_RUNTIME_PATCH_HANDLER_EVENTS } from "./runtime-patch-schema.ts";
import { automationStudioLlmDecisionRead, type AutomationStudioLlmDecisionReading } from "../decision-reading/index.ts";
import { automationStudioLlmWellFormedVerificationDefects } from "../verification-defects/index.ts";
import { automationStudioLlmWellFormedAnswerRecords, automationStudioLlmWellFormedVerificationChecked } from "../verification-checked/index.ts";

/** Every runtime patch kind a model may answer with; the in-run repair's two are offered only when a request declares them. */
const RUNTIME_PATCH_KINDS: readonly string[] = ["temporary_action_sequence", "temporary_wait_retry", "temporary_target_override", "temporary_recovery_subflow_call", "temporary_reroute", "add_handler", "replace_unit"];

export function parseAutomationStudioLlmProviderResult(
  value: unknown,
  expectedOutput: AutomationStudioLlmTaskRequest["expectedOutput"],
  flowBootstrap?: AutomationStudioLlmHarnessInput["flowBootstrap"],
  /**
   * The tools the evidence decision was offered, so a key of a tool's input
   * written beside `input` is moved into it before the decision is checked
   * (`../tool-call-keys/folded.ts`, run-mvcwp3wh-bcea2115). Absent, nothing moves.
   */
  evidenceTools?: NonNullable<AutomationStudioLlmHarnessInput["evidenceLoop"]>["tools"],
  /** Current verification replies must account for every negative verdict; persisted reads omit this flag. */
  currentVerification = false
): {
  response?: AutomationStudioLlmStructuredResponse;
  usage?: AutomationStudioLlmUsageSummary;
  diagnostics: AutomationStudioLlmDiagnostic[];
} {
  if (!boundedProviderResult(value)) return { diagnostics: [{ severity: "error", code: "llm_output.provider_result_too_large", message: "LLM provider result exceeded structural limits." }] };
  const diagnostics: AutomationStudioLlmDiagnostic[] = [];
  if (!isRecord(value)) {
    return { diagnostics: [{ severity: "error", code: "llm_output.invalid_provider_result", message: "LLM provider result must be an object." }] };
  }
  rejectUnexpectedFields(value, ["response", "usage", "diagnostics"], "providerResult", diagnostics);
  const responseDiagnostics: AutomationStudioLlmDiagnostic[] = [];
  const response = parseAutomationStudioLlmStructuredResponse(value.response, responseDiagnostics, flowBootstrap?.size, evidenceTools);
  diagnostics.push(...parseProviderDiagnostics(value.diagnostics), ...responseDiagnostics);
  if (currentVerification && isRecord(value.response) && isRecord(value.response.diagnosis) && value.response.diagnosis.answersRequest === "no") {
    const listed = value.response.diagnosis.defects;
    if (!Array.isArray(listed) || automationStudioLlmWellFormedVerificationDefects(listed).dropped.length) diagnostics.push({ severity: "error", code: "llm_output.verification_defects_required", message: "A current negative verification must list well-formed defects, or an explicit empty list when it finds none.", path: "response.diagnosis.defects" });
  }
  // A diagnosis's summary is prose nothing acts on (its fields carry the reading), and no grammar can ask for a non-empty
  // string, so a blank one is read as none, never refused (t875, lane B `run-mw4coxdn-e2b30c8c`: a Sonnet yes under the
  // native grammar wrote `summary: ""` and was not judged). What a judge reply must carry is `../verification-checked/reply-required.ts`.
  if (response) diagnostics.push(...validateAutomationStudioLlmOutput(response, expectedOutput, flowBootstrap).map((found) => response.kind === "diagnosis" && found.code === "llm_output.missing_summary"
    ? { ...found, severity: "warning" as const, code: "llm_output.diagnosis_summary_blank", message: "The diagnosis came with a blank summary, read as none: its fields carry the reading." }
    : found));
  const usage = parseAutomationStudioLlmUsage(value.usage, diagnostics);
  // Every finding (2026-09-30): past 200 the rest were suppressed under `llm_output.finding_limit`.
  return {
    ...(response ? { response: stripAutomationStudioLlmResponseMetadata(response) } : {}),
    ...(usage ? { usage } : {}),
    diagnostics
  };
}

function parseAutomationStudioLlmStructuredResponse(
  value: unknown,
  diagnostics: AutomationStudioLlmDiagnostic[],
  size?: AutomationStudioFlowBootstrapSizeLimits,
  evidenceTools?: NonNullable<AutomationStudioLlmHarnessInput["evidenceLoop"]>["tools"]
): AutomationStudioLlmStructuredResponse | undefined {
  value = diagnosisWithConfidenceUp(value);
  if (!isRecord(value)) {
    diagnostics.push({ severity: "error", code: "llm_output.invalid_response", message: "LLM response must be an object.", path: "response" });
    return undefined;
  }
  const kind = value.kind;
  if (kind !== "flow_bootstrap" && kind !== "evidence_tool_decision" && kind !== "diagnosis" && kind !== "runtime_patch" && kind !== "no_repair" && kind !== "change_proposal" && kind !== "instruction_suggestion") {
    diagnostics.push({ severity: "error", code: "llm_output.invalid_kind", message: "LLM response kind is missing or unsupported.", path: "response.kind" });
    return undefined;
  }
  const commonFields = ["kind", "summary", "metadata"];
  // An evidence decision as read: the one sent, as Core reads every decision
  // (`readEvidenceDecision`, `../decision-reading/`).
  let decision: unknown = value.decision;
  rejectUnexpectedFields(value, kind === "flow_bootstrap"
    ? [...commonFields, "plan"]
    : kind === "evidence_tool_decision"
      ? [...commonFields, "decision"]
    : kind === "diagnosis"
      ? [...commonFields, "confidence", "diagnosis", "truncatedAfterVerdict"]
    : kind === "instruction_suggestion"
      ? [...commonFields, "instructions"]
    : kind === "no_repair"
      ? [...commonFields, "reason"]
      : [...commonFields, "patches", "riskLevel"], "response", diagnostics);
  // Prose is read whole however long it runs (t869): a summary, a patch's reason, an instruction's words. Names and ids below keep their bound.
  if (typeof value.summary !== "string") diagnostics.push({ severity: "error", code: "llm_output.invalid_summary", message: "LLM response summary must be a string.", path: "response.summary" });
  if (value.metadata !== undefined && !isJsonObject(value.metadata)) diagnostics.push({ severity: "error", code: "llm_output.invalid_metadata", message: "LLM response metadata must be a JSON object.", path: "response.metadata" });
  if (kind === "flow_bootstrap") {
    const parsed = parseAutomationStudioFlowBootstrapPlan(value.plan, size);
    diagnostics.push(...parsed.issues.map((issue) => ({ ...issue, severity: issue.severity, path: issue.path ? `response.${issue.path}` : "response.plan" })));
  } else if (kind === "evidence_tool_decision") {
    // Read before the check, so the unexpected-field refusal below and every
    // later reader -- the tool's input checks, permissions, the repeat guard --
    // see the input the call meant.
    decision = readEvidenceDecision(value.decision, evidenceTools, diagnostics);
    validateUnknownEvidenceToolDecision(decision, diagnostics);
  } else if (kind === "diagnosis") {
    if (value.confidence !== undefined && (!isFiniteNumber(value.confidence) || value.confidence < 0 || value.confidence > 1)) diagnostics.push({ severity: "error", code: "llm_output.invalid_confidence", message: "Diagnosis confidence must be between 0 and 1.", path: "response.confidence" });
    validateUnknownDiagnosisFields(value.diagnosis, diagnostics);
    // An adapter's mark that the reply was cut after its verdict (t653): `true` or absent, nothing else.
    if (value.truncatedAfterVerdict !== undefined && value.truncatedAfterVerdict !== true) diagnostics.push({ severity: "error", code: "llm_output.invalid_truncated_after_verdict", message: "A diagnosis cut after its verdict is marked true or not at all.", path: "response.truncatedAfterVerdict" });
  } else if (kind === "runtime_patch") {
    if (!Array.isArray(value.patches)) diagnostics.push({ severity: "error", code: "llm_output.invalid_patches", message: "Runtime patches must be an array.", path: "response.patches" });
    else {
      if (value.patches.length > 100) diagnostics.push({ severity: "error", code: "llm_output.too_many_patches", message: "Runtime patch response cannot contain more than 100 patches.", path: "response.patches" });
      else value.patches.forEach((patch, index) => validateUnknownRuntimePatch(patch, index, diagnostics));
    }
    if (!isRiskLevel(value.riskLevel)) diagnostics.push({ severity: "error", code: "llm_output.invalid_risk", message: "Runtime patch riskLevel is invalid.", path: "response.riskLevel" });
  } else if (kind === "no_repair") {
    // A declined repair says which of the five ways the page said no. Free
    // prose is not one of them: a run's reason is read by a person and matched
    // on by the Lab.
    if (!isAutomationStudioNoRepairReason(value.reason)) diagnostics.push({ severity: "error", code: "llm_output.invalid_no_repair_reason", message: "A declined repair must name one of Core's no-repair reasons.", path: "response.reason" });
  } else if (kind === "change_proposal") {
    if (!Array.isArray(value.patches)) diagnostics.push({ severity: "error", code: "llm_output.invalid_patches", message: "Change proposal patches must be an array.", path: "response.patches" });
    else value.patches.forEach((patch, index) => validateUnknownChangePatch(patch, index, diagnostics));
    if (!isRiskLevel(value.riskLevel)) diagnostics.push({ severity: "error", code: "llm_output.invalid_risk", message: "Change proposal riskLevel is invalid.", path: "response.riskLevel" });
  } else {
    if (!Array.isArray(value.instructions)) diagnostics.push({ severity: "error", code: "llm_output.invalid_instructions", message: "Instruction suggestions must be an array.", path: "response.instructions" });
    else value.instructions.forEach((instruction, index) => validateUnknownInstructionSuggestion(instruction, index, diagnostics));
  }
  if (diagnostics.some((diagnostic) => diagnostic.severity === "error")) return undefined;
  if (kind === "diagnosis" && isRecord(value.diagnosis)) return { ...value, diagnosis: readDiagnosisText(value.diagnosis) } as unknown as AutomationStudioLlmStructuredResponse;
  if (kind === "evidence_tool_decision" && decision !== value.decision) return { ...value, decision } as unknown as AutomationStudioLlmStructuredResponse;
  return value as unknown as AutomationStudioLlmStructuredResponse;
}

/** A diagnosis's `confidence` written inside `diagnosis` moves up where the top level lacks it (run-mw48myz5 step 34); in both places it stays refused. */
function diagnosisWithConfidenceUp(value: unknown): unknown {
  if (!isRecord(value) || value.kind !== "diagnosis" || !isRecord(value.diagnosis) || value.diagnosis.confidence === undefined || value.confidence !== undefined) return value;
  const { confidence, ...rest } = value.diagnosis;
  return { ...value, confidence, diagnosis: rest };
}

const DIAGNOSIS_TEXT_FIELDS = ["expected", "observed", "changed"] as const;

function isBlankText(value: unknown): boolean {
  return typeof value === "string" && !value.trim();
}

/** Whether a diagnosis text runs past its bound once its surrounding whitespace is set aside. */
function isOverLongText(value: unknown): boolean {
  return typeof value === "string" && value.trim().length > AUTOMATION_STUDIO_LLM_DIAGNOSIS_TEXT_MAX_LENGTH;
}

/**
 * The parsed diagnosis as every consumer reads it: without the texts the model
 * left blank, and every other text whole.
 *
 * A blank text is a field it did not answer -- a judge that finds nothing to
 * change says so with `changed: ""` -- so it is dropped rather than refused, and
 * no consumer is handed an empty description.
 *
 * A text past the bound is read whole, trimmed, with a warning naming the field
 * (`validateUnknownDiagnosisFields`). It used to void the whole reply: live run
 * murwcmx2's judge answered a clear `no` with a 581-character `changed`, verify
 * read the refused reply as a call that never came back, and the refutation
 * both calls gave was recorded as unconfirmed. It was then read cut to the
 * bound, and that cut what Core weighed (t665, A8 frozen pair 8 candidate towels
 * `run-mvam0lys-2d3eb090` step 0063): a judge's true reason, that a stored row
 * is the wrong kind of thing, ran past the 500th character, so Core refuted the
 * half it was handed and labelled the whole reading contradicted -- text it never
 * read. Core never caps what a model wrote. The bound stays 500 in the
 * instruction and the output schema. A copy: the reply stays as it came.
 *
 * Legacy or non-verification `defects` (t752) retain their well-formed entries,
 * each rebuilt key by key; none well-formed is no field at all
 * (`../verification-defects/well-formed.ts`).
 */
function readDiagnosisText(diagnosis: Record<string, unknown>): Record<string, unknown> {
  const copy = { ...diagnosis };
  for (const field of DIAGNOSIS_TEXT_FIELDS) {
    const text = copy[field];
    if (isBlankText(text)) delete copy[field];
    else if (typeof text === "string" && text.length > AUTOMATION_STUDIO_LLM_DIAGNOSIS_TEXT_MAX_LENGTH) copy[field] = text.trim();
  }
  if (copy.defects !== undefined) {
    const { kept } = automationStudioLlmWellFormedVerificationDefects(copy.defects);
    copy.defects = kept;
  }
  if (copy.checked !== undefined) copy.checked = automationStudioLlmWellFormedVerificationChecked(copy.checked).kept;
  // What a yes says of the records asked for (t875): kept rebuilt, or not at all.
  if (copy.answerRecords !== undefined) {
    const records = automationStudioLlmWellFormedAnswerRecords(copy.answerRecords);
    if (records) copy.answerRecords = records;
    else delete copy.answerRecords;
  }
  return copy;
}

/**
 * The model's contribution to a diagnosis, checked key by key.
 *
 * Every key is named, every description is bounded, and every verdict is one of
 * three words. That is what makes this a channel rather than the `metadata`
 * opening it replaces: a field Core cannot check is not carried, so nothing
 * arbitrary can ride in beside the answer.
 */
function validateUnknownDiagnosisFields(value: unknown, diagnostics: AutomationStudioLlmDiagnostic[]): void {
  if (value === undefined) return;
  const path = "response.diagnosis";
  if (!isRecord(value)) {
    diagnostics.push({ severity: "error", code: "llm_output.invalid_diagnosis_fields", message: "Diagnosis fields must be an object.", path });
    return;
  }
  rejectUnexpectedFields(value, ["expected", "observed", "changed", "stillAchievable", "deterministicRecoveryPossible", "answersRequest", "defects", "checked", "answerRecords", "explorationNeeded", "patchNeeded"], path, diagnostics);
  // A malformed defect is dropped with a warning naming its place, never the
  // reply (t752): the verdict and every other defect stand. The warning says
  // nothing the model wrote.
  if (value.defects !== undefined) {
    for (const index of automationStudioLlmWellFormedVerificationDefects(value.defects).dropped) {
      diagnostics.push({ severity: "warning", code: "llm_output.diagnosis_defect_dropped", message: index === undefined ? "Diagnosis defects must be a list, and were dropped." : "A diagnosis defect was not a kind Core knows with its row and the request's words as text, and was dropped.", path: index === undefined ? `${path}.defects` : `${path}.defects[${index}]` });
    }
  }
  // Likewise a malformed cited cell (t810): dropped with a warning naming its place.
  if (value.checked !== undefined) {
    for (const index of automationStudioLlmWellFormedVerificationChecked(value.checked).dropped) {
      diagnostics.push({ severity: "warning", code: "llm_output.diagnosis_checked_dropped", message: index === undefined ? "Diagnosis checked cells must be a list, and were dropped." : "A cited cell was not a row, a column and a value as non-empty text, and was dropped.", path: index === undefined ? `${path}.checked` : `${path}.checked[${index}]` });
    }
  }
  // And a malformed account of the records asked for (t875): dropped with a warning, the verdict standing.
  if (value.answerRecords !== undefined && !automationStudioLlmWellFormedAnswerRecords(value.answerRecords)) {
    diagnostics.push({ severity: "warning", code: "llm_output.diagnosis_answer_records_dropped", message: "Diagnosis answerRecords was not a flag asked with an optional whole-number siteShows, and was dropped.", path: `${path}.answerRecords` });
  }
  for (const field of DIAGNOSIS_TEXT_FIELDS) {
    // Blank is omitted, not invalid: the instruction asks for an unanswerable field to be left out.
    const text = value[field];
    if (text === undefined || isBlankText(text)) continue;
    if (typeof text !== "string") {
      diagnostics.push({ severity: "error", code: "llm_output.invalid_diagnosis_text", message: `Diagnosis ${field} must be a string.`, path: `${path}.${field}` });
    } else if (isOverLongText(text)) {
      // Too long is read whole, not refused or cut (`readDiagnosisText`, t665): the verdict and the other fields stand.
      diagnostics.push({ severity: "warning", code: "llm_output.diagnosis_text_past_bound", message: `Diagnosis ${field} ran to ${text.trim().length} characters, past the ${AUTOMATION_STUDIO_LLM_DIAGNOSIS_TEXT_MAX_LENGTH}-character bound, and was read whole.`, path: `${path}.${field}` });
    }
  }
  for (const field of ["stillAchievable", "deterministicRecoveryPossible", "answersRequest"] as const) {
    if (value[field] !== undefined && value[field] !== "yes" && value[field] !== "no" && value[field] !== "unknown") {
      diagnostics.push({ severity: "error", code: "llm_output.invalid_diagnosis_verdict", message: `Diagnosis ${field} must be "yes", "no", or "unknown".`, path: `${path}.${field}` });
    }
  }
  for (const field of ["explorationNeeded", "patchNeeded"] as const) {
    if (value[field] !== undefined && typeof value[field] !== "boolean") {
      diagnostics.push({ severity: "error", code: "llm_output.invalid_diagnosis_flag", message: `Diagnosis ${field} must be a boolean.`, path: `${path}.${field}` });
    }
  }
}

/** The kinds an evidence decision may name; the feedback for a refused kind lists the same three. */
const EVIDENCE_DECISION_KINDS: readonly string[] = ["tool_call", "action_batch", "complete", "amend_draft"];

/**
 * An evidence decision as Core reads it (`../decision-reading/`, t1025), each
 * reading said as a diagnostic in Core's words, never the reply's: the same
 * reading the Anthropic adapter checks a reply as
 * (`../anthropic/decision-check.ts`), so the two never hold one reply to two
 * grammars.
 *
 * A decision whose kind said nothing Core knows and that can only be a tool
 * call is a warning, `llm_output.decision_kind_inferred` (R4: every refused
 * decision of 81 logged runs wrote `kind: "callId"`); a tool's input key moved
 * into `input` is `info`, `llm_output.key_moved_into_input`
 * (run-mvcwp3wh-bcea2115). A tool call's own key written `null`, a tool call
 * written flat under its tool's name, and a `toolId` that is a value the input
 * names for an offered tool are said the same way, so the step log shows a
 * reply was read rather than taken as written.
 */
function readEvidenceDecision(
  value: unknown,
  tools: NonNullable<AutomationStudioLlmHarnessInput["evidenceLoop"]>["tools"] | undefined,
  diagnostics: AutomationStudioLlmDiagnostic[]
): unknown {
  const read = automationStudioLlmDecisionRead(value, tools);
  for (const reading of read.readings) diagnostics.push(readingDiagnostic(reading));
  return read.decision;
}

function readingDiagnostic(reading: AutomationStudioLlmDecisionReading): AutomationStudioLlmDiagnostic {
  switch (reading.code) {
    case "own_key_nulls":
      return { severity: "info", code: "llm_output.null_key_read_as_absent", message: "A tool call's own optional key was written as null and read as not written.", path: "response.decision", metadata: { keys: reading.keys } };
    case "flat_tool_call":
      return { severity: "warning", code: "llm_output.flat_tool_call_read", message: `The decision named an offered tool as its kind with that tool's input keys beside it, so it was read as a call of that tool${reading.callIdFilled ? ", with a callId derived from the tool and its input" : ""}.`, path: "response.decision.kind", metadata: { toolId: reading.toolId, callIdFilled: reading.callIdFilled } };
    case "kind_inferred":
      return { severity: "warning", code: "llm_output.decision_kind_inferred", message: `The decision named no known kind but carried a toolId and an input object, so it was read as tool_call${reading.callIdFilled ? ", with a callId derived from the tool and its input" : ""}.`, path: "response.decision.kind", metadata: { kindWritten: reading.kindWritten, callIdFilled: reading.callIdFilled } };
    case "value_tool_id":
      return { severity: "warning", code: "llm_output.tool_id_read_from_input", message: "The decision's toolId was a value an offered tool's input takes, and its input named that value there, so it was read as a call of that tool.", path: "response.decision.toolId", metadata: { toolId: reading.toolId, key: reading.key } };
    case "keys_folded":
      return { severity: "info", code: "llm_output.key_moved_into_input", message: "A key the tool's input schema declares was written beside the tool call's input and was moved into it.", path: "response.decision", metadata: { toolId: reading.toolId, movedKeys: reading.movedKeys } };
    case "own_keys_lifted":
      return { severity: "info", code: "llm_output.own_key_lifted_from_input", message: "A tool call's own key was written inside its input, which does not take it, and was read beside the input.", path: "response.decision.input", metadata: { keys: reading.keys } };
  }
}

function validateUnknownEvidenceToolDecision(value: unknown, diagnostics: AutomationStudioLlmDiagnostic[]): void {
  const path = "response.decision";
  if (!isRecord(value)) {
    diagnostics.push({ severity: "error", code: "llm_output.invalid_evidence_decision", message: "Evidence decision must be an object.", path });
    return;
  }
  if (value.kind === "tool_call") {
    // `add`, `act` and `place` author the draft as the step is taken (`../evidence-loop-decision.ts`); the loop reads them strictly.
    rejectUnexpectedFields(value, ["kind", "callId", "toolId", "input", "add", "act", "place"], path, diagnostics);
    if (!validRequestIdentity(value.callId as string) || !validRequestIdentity(value.toolId as string) || !isJsonObject(value.input)) {
      diagnostics.push({ severity: "error", code: "llm_output.invalid_evidence_tool_call", message: "Evidence tool call fields are invalid.", path });
    }
    return;
  }
  if (value.kind === "action_batch") {
    rejectUnexpectedFields(value, ["kind", "actions"], path, diagnostics);
    const actions = value.actions;
    const ids = new Set<string>();
    if (!Array.isArray(actions) || actions.length === 0 || !actions.every((action) => {
      if (!isRecord(action) || action.kind !== "tool_call" || !validRequestIdentity(action.callId as string) || !validRequestIdentity(action.toolId as string) || !isJsonObject(action.input) || ids.has(action.callId as string)) return false;
      ids.add(action.callId as string);
      return Object.keys(action).every((key) => ["kind", "callId", "toolId", "input", "add", "act", "place"].includes(key));
    })) {
      diagnostics.push({ severity: "error", code: "llm_output.invalid_action_batch", message: "An action batch requires a nonempty ordered list of exact tool calls with distinct callIds and no per-action usage.", path: `${path}.actions` });
    }
    return;
  }
  if (value.kind === "complete") {
    // `processing` declares the task's result processing with the completion (`../evidence-loop-decision.ts`); the loop reads it strictly.
    rejectUnexpectedFields(value, ["kind", "result", "processing"], path, diagnostics);
    if (!isJsonObject(value.result)) diagnostics.push({ severity: "error", code: "llm_output.invalid_evidence_completion", message: "Evidence completion requires a JSON object result.", path });
    else if (value.processing !== undefined && !isJsonObject(value.processing)) diagnostics.push({ severity: "error", code: "llm_output.invalid_evidence_completion", message: "A completion's processing must be a JSON object.", path: `${path}.processing` });
    return;
  }
  // An edit to the draft the loop is accruing. Only the outer shape is checked
  // here; which steps exist and what may be said about them is the loop's, and
  // `runtime/flow-draft/` is where an edit that names no step is refused.
  if (value.kind === "amend_draft") {
    rejectUnexpectedFields(value, ["kind", "amendments"], path, diagnostics);
    if (!Array.isArray(value.amendments) || !value.amendments.length || !value.amendments.every(isRecord)) {
      diagnostics.push({ severity: "error", code: "llm_output.invalid_evidence_amendment", message: "A draft amendment decision must carry at least one amendment.", path });
    }
    return;
  }
  diagnostics.push({ severity: "error", code: "llm_output.invalid_evidence_decision", message: `Evidence decision kind is unsupported: decision.kind must be one of ${EVIDENCE_DECISION_KINDS.join(", ")}.`, path: `${path}.kind` });
}

function validateUnknownRuntimePatch(value: unknown, index: number, diagnostics: AutomationStudioLlmDiagnostic[]): void {
  const path = `response.patches.${index}`;
  if (!isRecord(value)) {
    diagnostics.push({ severity: "error", code: "llm_output.invalid_patch", message: "Runtime patch must be an object.", path });
    return;
  }
  const kind = value.kind;
  const common = ["kind", "reason", "metadata"];
  const fields = kind === "temporary_action_sequence" ? [...common, "targetNodeId", "steps", "consequences"]
    : kind === "temporary_wait_retry" ? [...common, "targetNodeId", "timeoutMs", "retryCount"]
      : kind === "temporary_target_override" ? [...common, "targetNodeId", "target", "consequences"]
        : kind === "temporary_recovery_subflow_call" ? [...common, "subflowId"]
          : kind === "temporary_reroute" ? [...common, "fromNodeId", "toNodeId"]
            : kind === "add_handler" || kind === "replace_unit" ? [...common, ...UNIT_REPAIR_PATCH_FIELDS[kind]]
              : common;
  rejectUnexpectedFields(value, fields, path, diagnostics);
  if (!RUNTIME_PATCH_KINDS.includes(String(kind))) diagnostics.push({ severity: "error", code: "llm_output.unsupported_runtime_patch", message: "Runtime patch kind is unsupported.", path: `${path}.kind` });
  if (typeof value.reason !== "string") diagnostics.push({ severity: "error", code: "llm_output.invalid_patch_reason", message: "Runtime patch reason must be a string.", path: `${path}.reason` });
  if (value.metadata !== undefined && !isJsonObject(value.metadata)) diagnostics.push({ severity: "error", code: "llm_output.invalid_metadata", message: "Runtime patch metadata must be a JSON object.", path: `${path}.metadata` });
  // What an acting patch says it would lastingly do: Core's classes only, since
  // a class Core does not know is one it cannot ask a person about. Absent is
  // read, not refused -- the patch stage records it as undeclared and does not
  // run it -- and a repeated class is harmless, so only the list is bounded.
  if (value.consequences !== undefined && (!Array.isArray(value.consequences) || value.consequences.length > AUTOMATION_STUDIO_ACTION_CONSEQUENCES.length * 2 || !value.consequences.every(isAutomationStudioActionConsequence))) {
    diagnostics.push({ severity: "error", code: "llm_output.invalid_patch_consequences", message: "Runtime patch consequences must be a list of Core's consequence classes.", path: `${path}.consequences` });
  }
  if (kind === "temporary_action_sequence") {
    if (!isBoundedString(value.targetNodeId) || !Array.isArray(value.steps) || !value.steps.length || value.steps.length > AUTOMATION_STUDIO_RUNTIME_PATCH_MAX_STEPS || !value.steps.every(isRuntimePatchStep)) {
      diagnostics.push({ severity: "error", code: "llm_output.invalid_action_sequence", message: "Temporary action sequence requires the node to insert before and between one and eight steps, each naming a definition and carrying only bounded parameters.", path });
    }
  } else if (kind === "temporary_wait_retry") {
    if (!isBoundedString(value.targetNodeId) || !isOptionalNonNegativeInteger(value.timeoutMs) || !isOptionalNonNegativeInteger(value.retryCount)) diagnostics.push({ severity: "error", code: "llm_output.invalid_wait_retry", message: "Temporary wait/retry fields are invalid.", path });
  } else if (kind === "temporary_target_override") {
    if (!isBoundedString(value.targetNodeId) || !isAutomationStudioModelAuthoredTargetOverrideTarget(value.target)) diagnostics.push({ severity: "error", code: "llm_output.invalid_target_override", message: "Temporary target override requires a target node and a target naming only opaque evidence handles.", path });
  } else if (kind === "temporary_recovery_subflow_call" && !isBoundedString(value.subflowId)) diagnostics.push({ severity: "error", code: "llm_output.invalid_recovery_subflow", message: "Recovery Subflow call requires a bounded subflowId.", path });
  else if (kind === "temporary_reroute" && (!isBoundedString(value.fromNodeId) || !isBoundedString(value.toNodeId))) diagnostics.push({ severity: "error", code: "llm_output.invalid_reroute", message: "Temporary reroute requires bounded from/to node IDs.", path });
  // A handler and a unit replacement are checked whole: every field bounded,
  // every fact condition well formed, and a target naming handles only.
  else if (kind === "add_handler" || kind === "replace_unit") {
    for (const message of unitRepairPatchProblems(value)) diagnostics.push({ severity: "error", code: `llm_output.invalid_${kind}`, message, path });
  }
}

function validateUnknownChangePatch(value: unknown, index: number, diagnostics: AutomationStudioLlmDiagnostic[]): void {
  const path = `response.patches.${index}`;
  if (!isRecord(value)) {
    diagnostics.push({ severity: "error", code: "llm_output.invalid_patch", message: "Change proposal patch must be an object.", path });
    return;
  }
  rejectUnexpectedFields(value, ["kind", "targetId", "summary", "before", "after", "metadata"], path, diagnostics);
  if (!["create_subflow", "edit_subflow", "edit_router", "edit_expectation", "edit_action_target", "edit_recovery", "promote_adaptation", "edit_instruction"].includes(String(value.kind))) diagnostics.push({ severity: "error", code: "llm_output.unsupported_patch_kind", message: "Change proposal patch kind is unsupported.", path: `${path}.kind` });
  if (value.targetId !== undefined && !isBoundedString(value.targetId)) diagnostics.push({ severity: "error", code: "llm_output.invalid_patch_target", message: "Change proposal targetId must be a bounded string.", path: `${path}.targetId` });
  if (typeof value.summary !== "string") diagnostics.push({ severity: "error", code: "llm_output.invalid_patch_summary", message: "Change proposal summary must be a string.", path: `${path}.summary` });
  if (value.before !== undefined && !isJsonValue(value.before)) diagnostics.push({ severity: "error", code: "llm_output.invalid_before", message: "Change proposal before value must be JSON.", path: `${path}.before` });
  if (value.after !== undefined && !isJsonValue(value.after)) diagnostics.push({ severity: "error", code: "llm_output.invalid_after", message: "Change proposal after value must be JSON.", path: `${path}.after` });
  if (value.metadata !== undefined && !isJsonObject(value.metadata)) diagnostics.push({ severity: "error", code: "llm_output.invalid_metadata", message: "Change proposal metadata must be a JSON object.", path: `${path}.metadata` });
}

function validateUnknownInstructionSuggestion(value: unknown, index: number, diagnostics: AutomationStudioLlmDiagnostic[]): void {
  const path = `response.instructions.${index}`;
  if (!isRecord(value)) {
    diagnostics.push({ severity: "error", code: "llm_output.invalid_instruction", message: "Instruction suggestion must be an object.", path });
    return;
  }
  rejectUnexpectedFields(value, ["title", "body", "scope", "tags"], path, diagnostics);
  if (typeof value.title !== "string" || typeof value.body !== "string") diagnostics.push({ severity: "error", code: "llm_output.invalid_instruction", message: "Instruction title and body must be strings.", path });
  if (value.scope !== undefined && !isJsonObject(value.scope)) diagnostics.push({ severity: "error", code: "llm_output.invalid_instruction_scope", message: "Instruction scope must be a JSON object.", path: `${path}.scope` });
  if (value.tags !== undefined && (!Array.isArray(value.tags) || !value.tags.every((tag) => typeof tag === "string"))) diagnostics.push({ severity: "error", code: "llm_output.invalid_instruction_tags", message: "Instruction tags must be strings.", path: `${path}.tags` });
}

function parseAutomationStudioLlmUsage(value: unknown, diagnostics: AutomationStudioLlmDiagnostic[]): AutomationStudioLlmUsageSummary | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value)) {
    diagnostics.push({ severity: "error", code: "llm_usage.invalid", message: "Provider usage must be an object.", path: "providerResult.usage" });
    return undefined;
  }
  rejectUnexpectedFields(value, ["inputTokens", "outputTokens", "totalTokens", "cacheHitInputTokens", "cacheMissInputTokens", "cacheWriteInputTokens", "estimatedCostUsd"], "providerResult.usage", diagnostics);
  for (const key of ["inputTokens", "outputTokens", "totalTokens", "cacheHitInputTokens", "cacheMissInputTokens", "cacheWriteInputTokens"] as const) {
    if (value[key] !== undefined && (!Number.isInteger(value[key]) || (value[key] as number) < 0)) diagnostics.push({ severity: "error", code: "llm_usage.invalid_token_count", message: `${key} must be a non-negative integer.`, path: `providerResult.usage.${key}` });
  }
  if (value.estimatedCostUsd !== undefined && (!isFiniteNumber(value.estimatedCostUsd) || value.estimatedCostUsd < 0)) diagnostics.push({ severity: "error", code: "llm_usage.invalid_cost", message: "estimatedCostUsd must be a non-negative finite number.", path: "providerResult.usage.estimatedCostUsd" });
  if (Number.isInteger(value.inputTokens) && Number.isInteger(value.outputTokens) && Number.isInteger(value.totalTokens)
    && value.totalTokens !== (value.inputTokens as number) + (value.outputTokens as number)) {
    diagnostics.push({ severity: "error", code: "llm_usage.inconsistent_total", message: "Provider totalTokens must equal inputTokens plus outputTokens.", path: "providerResult.usage.totalTokens" });
  }
  // The cache split divides the input rather than adding to it, so a report
  // whose halves do not make up the whole is not a report of this call.
  if (Number.isInteger(value.inputTokens) && Number.isInteger(value.cacheHitInputTokens) && Number.isInteger(value.cacheMissInputTokens)
    && (value.cacheHitInputTokens as number) + (value.cacheMissInputTokens as number) !== (value.inputTokens as number)) {
    diagnostics.push({ severity: "error", code: "llm_usage.inconsistent_cache_split", message: "Provider cacheHitInputTokens plus cacheMissInputTokens must equal inputTokens.", path: "providerResult.usage.cacheHitInputTokens" });
  }
  // What was written to the cache is part of what was not read from it.
  if (Number.isInteger(value.cacheWriteInputTokens) && Number.isInteger(value.inputTokens)
    && (value.cacheWriteInputTokens as number) > (value.inputTokens as number) - (Number.isInteger(value.cacheHitInputTokens) ? value.cacheHitInputTokens as number : 0)) {
    diagnostics.push({ severity: "error", code: "llm_usage.inconsistent_cache_split", message: "Provider cacheWriteInputTokens must be part of the input not read from the cache.", path: "providerResult.usage.cacheWriteInputTokens" });
  }
  return diagnostics.some((diagnostic) => diagnostic.code.startsWith("llm_usage.")) ? undefined : value as AutomationStudioLlmUsageSummary;
}

function parseProviderDiagnostics(value: unknown): AutomationStudioLlmDiagnostic[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 100) return [{ severity: "error", code: "llm_output.invalid_diagnostics", message: "Provider diagnostics must be a bounded array.", path: "providerResult.diagnostics" }];
  const parsed: AutomationStudioLlmDiagnostic[] = [];
  for (const [index, diagnostic] of value.entries()) {
    if (!isRecord(diagnostic)) {
      parsed.push({ severity: "error", code: "llm_output.invalid_diagnostic", message: "Provider diagnostic must be an object.", path: `providerResult.diagnostics.${index}` });
      continue;
    }
    if (!["info", "warning", "error"].includes(String(diagnostic.severity)) || typeof diagnostic.code !== "string" || !/^[a-z0-9_.-]{1,100}$/i.test(diagnostic.code) || !isBoundedString(diagnostic.message)) {
      parsed.push({ severity: "error", code: "llm_output.invalid_diagnostic", message: "Provider diagnostic fields are invalid.", path: `providerResult.diagnostics.${index}` });
      continue;
    }
    const severity = diagnostic.severity as AutomationStudioLlmDiagnostic["severity"];
    parsed.push({ severity, code: "llm.provider_diagnostic", message: `Provider reported a ${severity} diagnostic.` });
  }
  return parsed;
}

function rejectUnexpectedFields(value: Record<string, unknown>, allowed: string[], path: string, diagnostics: AutomationStudioLlmDiagnostic[]): void {
  const allowedFields = new Set(allowed);
  const besideToolCallInput = path === "response.decision" && value.kind === "tool_call";
  for (const key of Object.keys(value)) {
    if (!allowedFields.has(key)) diagnostics.push({
      severity: "error", code: "llm_output.unexpected_field", message: "Provider output contained an unexpected field.",
      // Only a known grammar key can refine this path. Reflecting arbitrary
      // provider keys would carry private text through the diagnostic channel.
      path: besideToolCallInput && key === "write" ? "response.decision.write" : path,
      // Any other key beside a tool call's input belongs inside it, or nowhere
      // (run-mvcwp3wh-bcea2115): said by Core's constant, never by the key.
      ...(besideToolCallInput && key !== "write" ? { metadata: { expectedPath: "response.decision.input" } } : {})
    });
  }
}

/**
 * Whether a provider result is one a walk can finish: no cycle, nesting within the recursion guard, and no more values than a
 * reply could hold. **It refuses nothing a model wrote (t869).** The transport reads at most
 * `AUTOMATION_STUDIO_LLM_ABSOLUTE_MAX_RESPONSE_BYTES` of a reply and a JSON value takes at least a byte, so only an object no
 * reply could be, a stand-in's, comes near it. It stood at 10,000 values, 1,000 in a list or an object and 20 levels, where a
 * paid completion carrying a long table was refused whole.
 */
function boundedProviderResult(root: unknown): boolean {
  const stack: Array<{ value: unknown; depth: number }> = [{ value: root, depth: 0 }];
  const seen = new Set<object>();
  let visited = 0;
  while (stack.length) {
    const { value, depth } = stack.pop()!;
    if (++visited > AUTOMATION_STUDIO_LLM_ABSOLUTE_MAX_RESPONSE_BYTES || depth > AUTOMATION_STUDIO_JSON_MAX_DEPTH) return false;
    if (value === null || typeof value !== "object") continue;
    if (seen.has(value)) return false;
    seen.add(value);
    if (Array.isArray(value)) {
      if (value.length > AUTOMATION_STUDIO_LLM_ABSOLUTE_MAX_RESPONSE_BYTES) return false;
      for (let index = 0; index < value.length; index += 1) stack.push({ value: value[index], depth: depth + 1 });
    } else {
      const keys = Object.keys(value);
      if (keys.length > AUTOMATION_STUDIO_LLM_ABSOLUTE_MAX_RESPONSE_BYTES) return false;
      for (const key of keys) stack.push({ value: (value as Record<string, unknown>)[key], depth: depth + 1 });
    }
  }
  return true;
}

function isOptionalNonNegativeInteger(value: unknown): boolean {
  return value === undefined || (Number.isInteger(value) && (value as number) >= 0);
}

/**
 * One step a repair runs -- inserted before a node, a handler's body, or a
 * unit's replacement -- checked at the boundary: a definition id, an optional
 * label, and parameters that are JSON and small.
 *
 * The parameters are not read here and must not be. They are the node
 * definition's own declared parameters, in the vocabulary of whichever domain
 * owns the definition, and Core has never known what any of them mean -- the
 * authoring path writes the same values for a node it creates. What Core owes
 * them is a bound, so a page's text cannot arrive inside one and become a graph
 * write; the registry the executor dispatches through refuses a definition or a
 * parameter it does not know, long before the step runs.
 */
function isRuntimePatchStep(value: unknown): boolean {
  if (!isRecord(value)) return false;
  for (const key of Object.keys(value)) if (!["definitionId", "label", "parameters", "key"].includes(key)) return false;
  if (!isBoundedString(value.definitionId)) return false;
  if (value.label !== undefined && !isBoundedString(value.label)) return false;
  if (value.parameters !== undefined && !isJsonObject(value.parameters)) return false;
  if (value.key !== undefined && !isBoundedString(value.key)) return false;
  return JSON.stringify(value).length <= AUTOMATION_STUDIO_RUNTIME_PATCH_STEP_MAX_SERIALIZED_LENGTH;
}

// The boundary check of a model's `add_handler` and `replace_unit` patch: the
// shape, each field bounded, and nothing the shapes do not name. What depends
// on the event or the unit -- a completion check a `before` handler must
// carry, a disposition its event may not take -- is the output validation's
// (`./output-validation.ts`), which reads the typed patch.

/** The fields a handler is written with, in `add_handler` itself and in a `replace_unit`'s `handler`. */
const HANDLER_FIELDS = ["event", "scope", "when", "completionCheck", "steps", "then"] as const;

/** The fields each unit-repair kind may carry, beside the ones every patch carries. */
const UNIT_REPAIR_PATCH_FIELDS: Readonly<Record<"add_handler" | "replace_unit", readonly string[]>> = Object.freeze({
  add_handler: [...HANDLER_FIELDS, "consequences"],
  replace_unit: ["unit", "steps", "handler", "failedEdgeTo", "consequences"]
});

const EVENTS: ReadonlySet<string> = new Set(AUTOMATION_STUDIO_RUNTIME_PATCH_HANDLER_EVENTS);
/** The words a handler's `then` may use. */
const HANDLER_THEN_KINDS = ["resume", "route", "resolve", "give_up"] as const;
const THEN_KINDS: ReadonlySet<string> = new Set(HANDLER_THEN_KINDS);
const OPS: ReadonlySet<string> = new Set(AUTOMATION_STUDIO_FACT_CONDITION_OPS);

/**
 * What is wrong with a raw unit-repair patch, in plain sentences; empty when
 * nothing is. `value.kind` is `add_handler` or `replace_unit`.
 */
function unitRepairPatchProblems(value: Record<string, unknown>): string[] {
  if (value.kind === "add_handler") return handlerProblems(value, "The handler");
  if (value.kind !== "replace_unit") return [];
  const problems: string[] = [];
  const unit = value.unit;
  if (!isRecord(unit) || !["node", "handler", "part"].includes(String(unit.kind))) {
    return ["The unit must be { kind: \"node\", nodeId }, { kind: \"handler\", nodeId } or { kind: \"part\", subflowId }."];
  }
  const idKey = unit.kind === "part" ? "subflowId" : "nodeId";
  if (Object.keys(unit).some((key) => key !== "kind" && key !== idKey) || !isRepairId(unit[idKey])) problems.push(`A ${String(unit.kind)} unit is named by ${idKey} alone, a bounded identifier.`);
  if (unit.kind === "handler") {
    if (value.steps !== undefined) problems.push("A handler is replaced by a handler, not by steps.");
    if (!isRecord(value.handler)) problems.push("A handler unit's replacement must be a handler.");
    else {
      if (Object.keys(value.handler).some((key) => !(HANDLER_FIELDS as readonly string[]).includes(key))) problems.push("The replacement handler carries a field a handler does not have.");
      problems.push(...handlerProblems(value.handler, "The replacement handler"));
    }
  } else {
    if (value.handler !== undefined) problems.push(`A ${String(unit.kind)} is replaced by steps, not by a handler.`);
    problems.push(...stepsProblems(value.steps, "The replacement"));
  }
  if (value.failedEdgeTo !== undefined && (unit.kind !== "node" || !isRepairId(value.failedEdgeTo))) {
    problems.push("Only a node's replacement may name where its failure goes, by a bounded node id.");
  }
  return problems;
}

function handlerProblems(value: Record<string, unknown>, subject: string): string[] {
  const problems: string[] = [];
  if (!EVENTS.has(String(value.event))) problems.push(`${subject} must run at one of ${AUTOMATION_STUDIO_RUNTIME_PATCH_HANDLER_EVENTS.join(", ")}.`);
  const scopeProblem = handlerScopeProblem(value.scope);
  if (scopeProblem) problems.push(`${subject}'s scope ${scopeProblem}`);
  problems.push(...conditionListProblems(value.when, `${subject}'s when`));
  if (value.completionCheck !== undefined) problems.push(...conditionListProblems(value.completionCheck, `${subject}'s completionCheck`));
  problems.push(...stepsProblems(value.steps, `${subject}'s body`));
  const thenProblem = handlerThenProblem(value.then);
  if (thenProblem) problems.push(`${subject}'s then ${thenProblem}`);
  return problems;
}

function handlerScopeProblem(value: unknown): string | undefined {
  if (!isRecord(value)) return "must be { kind: \"nodes\", nodeIds } or { kind: \"subflow\" }.";
  if (value.kind === "nodes") {
    const ids = value.nodeIds;
    if (Object.keys(value).some((key) => key !== "kind" && key !== "nodeIds")) return "names nodes by nodeIds alone.";
    if (!Array.isArray(ids) || !ids.length || ids.length > BOUNDS.maxScopeNodeIds || !ids.every(isRepairId)) return `must name between one and ${BOUNDS.maxScopeNodeIds} node ids.`;
    return undefined;
  }
  if (value.kind === "subflow") {
    if (Object.keys(value).some((key) => key !== "kind" && key !== "inherit")) return "for a part carries only inherit.";
    if (value.inherit !== undefined && typeof value.inherit !== "boolean") return "inherit must be true or false.";
    return undefined;
  }
  return "must be nodes or this part; a repair never registers a handler for the whole automation.";
}

function handlerThenProblem(value: unknown): string | undefined {
  if (!isRecord(value) || !THEN_KINDS.has(String(value.kind))) return `must be one of ${HANDLER_THEN_KINDS.join(", ")}.`;
  const extra = (allowed: string[]) => Object.keys(value).some((key) => key !== "kind" && !allowed.includes(key));
  if (value.kind === "route") return extra(["checkpointId"]) || !isRepairId(value.checkpointId) ? "route names its checkpoint by checkpointId alone." : undefined;
  if (value.kind === "resolve") {
    if (extra(["outputs"]) || !isJsonObject(value.outputs)) return "resolve carries its outputs as one JSON object.";
    return JSON.stringify(value.outputs).length > BOUNDS.maxResolveOutputsLength ? `resolve's outputs exceed ${BOUNDS.maxResolveOutputsLength} characters.` : undefined;
  }
  return extra([]) ? `${String(value.kind)} carries nothing else.` : undefined;
}

function stepsProblems(value: unknown, subject: string): string[] {
  if (!Array.isArray(value) || !value.length || value.length > AUTOMATION_STUDIO_RUNTIME_PATCH_MAX_STEPS) return [`${subject} must be between one and ${AUTOMATION_STUDIO_RUNTIME_PATCH_MAX_STEPS} steps.`];
  return value.every(isRuntimePatchStep) ? [] : [`${subject} has a step that does not name a definition or carries more than bounded parameters.`];
}

function conditionListProblems(value: unknown, subject: string): string[] {
  if (!Array.isArray(value) || value.length > BOUNDS.maxConditions) return [`${subject} must be a list of at most ${BOUNDS.maxConditions} fact conditions.`];
  return value.flatMap((condition, index) => (isModelFactCondition(condition) ? [] : [`${subject} entry ${index + 1} is not a fact condition: a non-empty fact of at most ${BOUNDS.maxFactLength} characters, an op of ${AUTOMATION_STUDIO_FACT_CONDITION_OPS.join(", ")}, an optional bounded value, and an optional target naming only evidence handles.`]));
}

/**
 * A fact condition as a model may write one. Its `target`, when there is one,
 * names evidence handles and nothing else, the rule a target override keeps:
 * a locator never enters a graph through a model.
 */
function isModelFactCondition(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (Object.keys(value).some((key) => !["fact", "op", "value", "target"].includes(key))) return false;
  if (typeof value.fact !== "string" || !value.fact.trim() || value.fact.length > BOUNDS.maxFactLength) return false;
  if (!OPS.has(String(value.op))) return false;
  if (value.value !== undefined && !isConditionValue(value.value)) return false;
  return value.target === undefined || isAutomationStudioModelAuthoredTargetOverrideTarget(value.target);
}

function isConditionValue(value: unknown): boolean {
  if (value === null || typeof value === "boolean" || isFiniteNumber(value)) return true;
  if (typeof value === "string") return value.length <= BOUNDS.maxValueLength;
  if (!isRecord(value) || Object.keys(value).length !== 1) return false;
  const name = value.input ?? value.value;
  return typeof name === "string" && name.trim().length > 0 && name.length <= BOUNDS.maxValueLength;
}

function isRepairId(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= BOUNDS.maxIdLength;
}

function isRiskLevel(value: unknown): value is "low" | "medium" | "high" | "destructive" {
  return value === "low" || value === "medium" || value === "high" || value === "destructive";
}
