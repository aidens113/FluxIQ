// Loop recovery steers the task and preserves its starting model.
import { automationStudioLlmEvidenceLoopDecisionOptions } from "./decision-options.ts";
import type { JsonObject, JsonValue } from "../../../core/index.ts";
import { emitAutomationStudioActivity } from "../../activity/index.ts";
import { automationStudioFlowDraftStepWordsOf } from "../../flow-authoring/draft/index.ts";
import { automationStudioLlmDecisionContextSupersede } from "../decision-context/supersede.ts";
import { AUTOMATION_STUDIO_LLM_LOOP_DECISION_TOOL_ID, automationStudioLlmLoopDecisionAsk } from "../loop-decision/index.ts";
import type { AutomationStudioLlmEvidenceLoopDecision, AutomationStudioLlmEvidenceLoopResult, AutomationStudioLlmEvidenceToolExecutionResult } from "../evidence-loop/index.ts";
import { automationStudioLlmCallDeclaresLasting, automationStudioLlmEvidenceCallWritten, automationStudioLlmEvidenceRetriesLater, type AutomationStudioLlmEvidenceRepeatedOutcome } from "../repeat-guard/index.ts";
import {
  AUTOMATION_STUDIO_LLM_EVIDENCE_LOOP_CHECK_TOOL_ID, AUTOMATION_STUDIO_LLM_EVIDENCE_LOOP_STEERED_CODE,
  automationStudioLlmLoopChatWords, automationStudioLlmLoopDigest, automationStudioLlmLoopMeaningfulInput, automationStudioLlmLoopRowBound, automationStudioLlmLoopRowDigests, automationStudioLlmLoopSteerNote, automationStudioLlmLoopStepFolder, automationStudioLlmLoopViewLineDigests,
  type AutomationStudioLlmLoopAmendment, type AutomationStudioLlmLoopCall, type AutomationStudioLlmLoopFinding
} from "../repeat-guard/loop-detection/index.ts";
import { automationStudioLlmEvidenceReplayFacts } from "./replay-facts.ts";
import type { AutomationStudioLlmEvidenceDecisionHandlerContext } from "./types.ts";
import type { AutomationStudioLlmEvidenceRefusedRepeatNext } from "./refused-repeat.ts";

type ToolCall = Extract<AutomationStudioLlmEvidenceLoopDecision, { kind: "tool_call" }>;

/** The earlier outcome a call refused on a finding is told about, in the repeat guard's own shape. */
function outcomeOf(finding: AutomationStudioLlmLoopFinding): AutomationStudioLlmEvidenceRepeatedOutcome {
  return { callId: finding.callId ?? "", outcome: finding.pattern as AutomationStudioLlmEvidenceRepeatedOutcome["outcome"], repeats: finding.repeats, toolIds: finding.toolIds };
}

/** Whether the ladder refuses this call before it runs. */
export function automationStudioLlmEvidenceLoopCheck(context: AutomationStudioLlmEvidenceDecisionHandlerContext, decision: ToolCall): AutomationStudioLlmEvidenceRepeatedOutcome | undefined {
  if (context.repeatPolicy?.mode === "off") return undefined;
  const finding = context.loops.check(decision.toolId, decision.input, context.contextOf(decision.toolId), context.repeats.state(), () => automationStudioFlowDraftStepWordsOf(context.input.describeCall, { toolId: decision.toolId, value: decision.input })?.target);
  return finding ? outcomeOf(finding) : undefined;
}

/** Whether the ladder refuses this edit before any of it runs. */
export function automationStudioLlmEvidenceLoopCheckAmendment(context: AutomationStudioLlmEvidenceDecisionHandlerContext, key: string, draftBefore: string): AutomationStudioLlmEvidenceRepeatedOutcome | undefined {
  if (context.repeatPolicy?.mode === "off") return undefined;
  const finding = context.loops.checkAmendment(key, draftBefore);
  return finding ? outcomeOf(finding) : undefined;
}

/** The digest an edit is known by to the detector: what it asks, free text out. */
export function automationStudioLlmEvidenceLoopAmendmentKey(amendments: unknown): string {
  return automationStudioLlmLoopDigest(automationStudioLlmLoopMeaningfulInput({ amendments } as JsonObject));
}

/** Tells the model and the person, and puts it on the run's record. */
function steer(context: AutomationStudioLlmEvidenceDecisionHandlerContext, iteration: number, finding: AutomationStudioLlmLoopFinding): void {
  const decides = context.toolIds.has(AUTOMATION_STUDIO_LLM_LOOP_DECISION_TOOL_ID);
  const decide = decides ? automationStudioLlmLoopDecisionAsk(context.loops.cameBack(finding), automationStudioLlmEvidenceLoopDecisionOptions(context)) : undefined;
  const note = automationStudioLlmLoopSteerNote(finding, context.input.draft === false ? "undrafted" : "drafted", finding.pattern !== "same_act" || context.input.loopSignal !== undefined, decide);
  context.accountEvidence(note);
  automationStudioLlmDecisionContextSupersede(context.evidence, AUTOMATION_STUDIO_LLM_EVIDENCE_LOOP_CHECK_TOOL_ID);
  context.evidence.push({ callId: `${AUTOMATION_STUDIO_LLM_EVIDENCE_LOOP_CHECK_TOOL_ID}.${iteration}`, toolId: AUTOMATION_STUDIO_LLM_EVIDENCE_LOOP_CHECK_TOOL_ID, value: note });
  context.recordRow({ iteration, decision: "tool_call", toolId: finding.toolIds.at(-1) ?? AUTOMATION_STUDIO_LLM_EVIDENCE_LOOP_CHECK_TOOL_ID, resultCode: AUTOMATION_STUDIO_LLM_EVIDENCE_LOOP_STEERED_CODE, resultReason: finding.pattern });
  automationStudioLlmLoopStepFolder(iteration, "steer", finding);
  const { title, text } = automationStudioLlmLoopChatWords(finding);
  emitAutomationStudioActivity({ phase: "thinking", label: title, detail: { kind: "thought", title, text, status: "succeeded" } });
}

/** Where a call left the work, from the page its route state names: a digest, compared for equality. Read by shape: a result with none has no place. */
function placeOf(returned: unknown): { placeAfter?: string } {
  const routeState = (returned as { routeState?: { page?: { location?: unknown } } } | null | undefined)?.routeState;
  const location = routeState?.page?.location;
  return typeof location === "string" ? { placeAfter: automationStudioLlmLoopDigest(location) } : {};
}

/** One call as the loop knows it once it has run. */
export type AutomationStudioLlmEvidenceLoopRanFacts = {
  decision: ToolCall;
  /** What the model was shown of the call: its evidence. */
  answer: JsonValue;
  /** The call's whole result: its row digests read the private captured rows it holds (`../kept-rows/kept-rows.ts`). */
  execution: Pick<AutomationStudioLlmEvidenceToolExecutionResult, "evidence" | "outputs" | "effectApplied" | "resultCode" | "failure" | "personNeeded" | "ownRetestBound"> & { draft?: AutomationStudioLlmEvidenceToolExecutionResult["draft"] | undefined };
  /** The result as the caller returned it: its route state, which the result's parser lists and never reads, is taken from here. */
  returned: unknown;
  effect: "observe" | "mutate";
  refused: boolean;
  stateBefore: string | undefined;
  stateAfter: string | undefined;
  /** Not the model's to be counted: a rerun, measured as its amendment, a check or a batch member. */
  notCounted: boolean;
  /** What the call really ran with, which names its target by fingerprint where the input names it by handle. */
  ranWith: JsonObject | undefined;
  /** The domain's name for what the call acts on, asked before it ran. */
  targetWords: string | undefined;
};

/** A call ran: what it showed, the steer that follows from it, and how the round stops if refusing has already not worked. */
export function automationStudioLlmEvidenceLoopRan(context: AutomationStudioLlmEvidenceDecisionHandlerContext, iteration: number, facts: AutomationStudioLlmEvidenceLoopRanFacts): Extract<AutomationStudioLlmEvidenceRefusedRepeatNext, { kind: "stalled" | "end" }> | undefined {
  if (context.repeatPolicy?.mode === "off") return undefined;
  const { decision, answer, execution, returned, effect, refused, stateBefore, stateAfter, notCounted, ranWith, targetWords } = facts;
  const { readRowsKey } = context.input;
  const rows = automationStudioLlmLoopRowDigests(execution, readRowsKey);
  if (rows && execution.effectApplied) context.repeats.clearTool?.("core.set_result_processing");
  const explicitLasting = automationStudioLlmCallDeclaresLasting({ decisionInput: decision.input, ranWith, draft: execution.draft });
  const repeatable = context.input.isRepeatableAction?.(decision.toolId, decision.input) === true;
  const view = execution.evidence && typeof execution.evidence === "object" && !Array.isArray(execution.evidence) ? execution.evidence.view : undefined;
  const viewLines = automationStudioLlmLoopViewLineDigests(view);
  const call: AutomationStudioLlmLoopCall = {
    callId: decision.callId, toolId: decision.toolId, input: decision.input, context: context.contextOf(decision.toolId), stateBefore, stateAfter, effect,
    effectApplied: execution.effectApplied, refused, ...(execution.resultCode ? { resultCode: execution.resultCode } : {}), ...(rows ? { rows } : {}), ...(viewLines ? { viewLines } : {}), answer: automationStudioLlmLoopDigest(answer),
    ...(ranWith ? { ranAs: ranWith } : {}), ...(targetWords !== undefined ? { targetWords } : {}), ...placeOf(returned),
    // Stated lasting: what the call declared it would lastingly do, or an act of the instruction it says it does.
    ...(explicitLasting || decision.act !== undefined ? { lasting: true } : {}),
    ...(explicitLasting ? { explicitLasting: true } : {}),
    ...(repeatable ? { repeatable: true } : {}),
    ...(decision.act !== undefined ? { act: decision.act } : {}), ...(decision.input.undoes !== undefined ? { undo: true } : {}), ...(automationStudioLlmLoopRowBound(decision.input) ? { rowBound: true } : {}),
    // A replay of the Flow's own steps, from whichever step: whether it changed the result or reached the end (t973).
    ...automationStudioLlmEvidenceReplayFacts(decision.toolId, decision.input, answer, refused),
    exempt: notCounted || execution.personNeeded === true || (execution.ownRetestBound === true && execution.effectApplied) || automationStudioLlmEvidenceRetriesLater(execution, { consecutiveUnchangedViewNotSettled: context.repeats.viewNotSettledStreak?.() })
      || automationStudioLlmEvidenceCallWritten({ input: decision.input, refused, resultCode: execution.resultCode })
  };
  const state = stateBefore ?? context.repeats.state();
  const guarded = state !== undefined && context.repeats.blocks(decision.toolId, decision.input, state) !== undefined;
  const before = context.loops.tally();
  const finding = context.loops.ran(call, guarded);
  if (finding) steer(context, iteration, finding);
  else if (!context.loops.engaged()) automationStudioLlmDecisionContextSupersede(context.evidence, AUTOMATION_STUDIO_LLM_EVIDENCE_LOOP_CHECK_TOOL_ID);
  return before.steered === context.loops.tally().steered ? context.loopOverdue(iteration) : undefined;
}

/** A repeat the loop found from what it already counts, outside the detector (a run of looks, `./searching.ts`, t1008): steered as the detector's own are, or counted on the ladder where a steer already stands. */
export function automationStudioLlmEvidenceLoopCaught(context: AutomationStudioLlmEvidenceDecisionHandlerContext, iteration: number, finding: AutomationStudioLlmLoopFinding): void {
  if (context.repeatPolicy?.mode === "off") return;
  const steered = context.loops.caught(finding);
  if (steered) steer(context, iteration, steered);
}

/** An edit settled: the steer that follows from it, if any. */
export function automationStudioLlmEvidenceLoopAmended(context: AutomationStudioLlmEvidenceDecisionHandlerContext, iteration: number, amendment: AutomationStudioLlmLoopAmendment): void {
  if (context.repeatPolicy?.mode === "off") return;
  const finding = context.loops.amended(amendment);
  if (finding) steer(context, iteration, finding);
}
