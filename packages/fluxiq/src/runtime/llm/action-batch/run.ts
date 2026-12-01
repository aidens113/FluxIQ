import type { JsonObject, JsonValue } from "../../../core/index.ts";
import { runWithAutomationStudioActionAssessments } from "../../action-permission-requests/assessment-observation/index.ts";
import type { AutomationStudioLlmEvidenceDecisionHandlerContext } from "../decision-handlers/index.ts";
import type { AutomationStudioLlmEvidenceLoopDecision, AutomationStudioLlmEvidenceLoopResult, AutomationStudioLlmEvidenceTool } from "../evidence-loop/index.ts";
import { automationStudioLlmEvidenceUnusedCallId } from "../evidence-loop/call-id.ts";
import type { automationStudioLlmEvidenceParseToolExecutionResult } from "../evidence-loop-decision.ts";
import type { automationStudioLlmEvidenceToolAdmission } from "../prior-nodes/index.ts";
import type { AutomationStudioLlmEvidenceEntry } from "../context-window.ts";
import { automationStudioLlmActionBatchAssessment } from "./assessment.ts";
import { automationStudioLlmActionBatchGate } from "./gate.ts";
import type { AutomationStudioLlmActionBatchControls } from "./controls.ts";

type Call = Extract<AutomationStudioLlmEvidenceLoopDecision, { kind: "tool_call" }>;
type Receipt = ReturnType<typeof automationStudioLlmEvidenceParseToolExecutionResult>;
type Stop = "action_not_executable" | "not_offered" | "repeat_refused" | "dispatch_failed" | "permission_required" | "permission_unavailable" | "person_needed" | "observation_unavailable" | "observation_failed" | "continuation_unavailable" | "source_unavailable" | "target_changed" | "target_unavailable" | "cancelled" | "loop_stopped" | "budget_exhausted";

/** New calls share the ordinary settlement door, never the prior-call replay transport. */
export async function automationStudioLlmActionBatchRun(input: {
  context: AutomationStudioLlmEvidenceDecisionHandlerContext;
  iteration: number;
  decision: Extract<AutomationStudioLlmEvidenceLoopDecision, { kind: "action_batch" }>;
  callIds: Set<string>;
  /** The call's admission, and whether the loop's time ran out before it: a batch member never starts past the deadline. */
  admit(call: Call): ReturnType<typeof automationStudioLlmEvidenceToolAdmission> & { deadline: boolean };
  runCall(callId: string, call: Call, tool: AutomationStudioLlmEvidenceTool, signature: string, settled: (receipt: Receipt, observationFailed?: boolean) => void, stop: () => void): Promise<AutomationStudioLlmEvidenceLoopResult | undefined>;
  recover(call: Call): Promise<AutomationStudioLlmEvidenceLoopResult | undefined>;
  controls: AutomationStudioLlmActionBatchControls;
}): Promise<AutomationStudioLlmEvidenceLoopResult | undefined> {
  const { context: ctx, decision, iteration } = input;
  const executed: JsonObject[] = [];
  let reason: Stop | undefined;
  let terminal: AutomationStudioLlmEvidenceLoopResult | undefined;
  let denied: Extract<ReturnType<typeof automationStudioLlmActionBatchGate>, { allowed: false }> | undefined;
  let before = currentObservation(ctx, input.controls.viewGroups);
  for (const action of decision.actions) {
    if (ctx.input.signal?.aborted) {
      reason = "cancelled";
      break;
    }
    const admitted = automationStudioLlmActionBatchGate(ctx, iteration, action, input.admit(action), input.controls);
    if (!admitted.allowed) {
      denied = admitted;
      reason = admitted.reason;
      break;
    }
    const callId = automationStudioLlmEvidenceUnusedCallId(input.callIds, action.callId);
    let receipt: Receipt;
    let observationFailed = false;
    let stopped = false;
    const assessment = automationStudioLlmActionBatchAssessment(callId, admitted.tool);
    const observedAt = ctx.evidence.length;
    terminal = await runWithAutomationStudioActionAssessments(assessment.scope, () => input.runCall(callId, callId === action.callId ? action : { ...action, callId }, admitted.tool, admitted.signature, (settled, failed) => {
      receipt = settled;
      observationFailed = failed === true;
    }, () => { stopped = true; }));
    const failed = !receipt || receipt.failure !== undefined || (isObject(receipt.evidence) && receipt.evidence.ok === false);
    executed.push({ callId, ...(callId === action.callId ? {} : { requestedCallId: action.callId }), toolId: action.toolId, status: failed ? "failed" : "succeeded", ...(receipt?.resultCode ? { resultCode: receipt.resultCode } : {}) });
    // Only host execution receipts carry this framework-owned marker after a cleared question.
    const person = receipt?.personNeeded === true || (isObject(receipt?.evidence) && receipt.evidence.personCompletedCheck === true);
    const after = currentObservation(ctx, input.controls.viewGroups, observedAt);
    const permission = assessment.stop(receipt?.draft?.effect === "mutate");
    if (person) reason = "person_needed";
    else if (permission === "permission_required") reason = permission;
    else if (failed) reason = "dispatch_failed";
    else if (observationFailed) reason = "observation_failed";
    else if (permission) reason = permission;
    else if (terminal || stopped) reason = "loop_stopped";
    else if (decision.actions.length > executed.length) {
      const hook = ctx.input.validateActionContinuation;
      const scope = ctx.input.actionContinuationScope;
      if (before === undefined || after === undefined) reason = "observation_unavailable";
      else if (!hook || !scope) reason = "continuation_unavailable";
      else {
        try {
          const checked = hook({ ...scope, remaining: decision.actions.slice(executed.length).map(({ toolId, input: value }) => ({ toolId, input: structuredClone(value) })), before: before.value, after: after.value });
          if (checked?.ok !== true) reason = checked?.reason === "target_changed" || checked?.reason === "target_unavailable" ? checked.reason : "source_unavailable";
        } catch {
          reason = "source_unavailable";
        }
      }
    }
    before = after;
    if (reason) break;
  }
  const skipped = decision.actions.slice(executed.length).map(({ callId, toolId }) => ({ callId, toolId, reason: reason ?? "loop_stopped" }));
  const summary: JsonObject = { status: skipped.length || reason ? "stopped" : "completed", executed, skipped, ...(reason ? { reason } : {}), currentViewAvailable: before !== undefined, ...(before === undefined ? {} : { currentView: { callId: before.callId, toolId: before.toolId } }) };
  const callId = automationStudioLlmEvidenceUnusedCallId(input.callIds, `core.action_batch.${iteration}`);
  input.callIds.add(callId);
  const evidenceBytes = ctx.accountEvidence(summary);
  ctx.evidence.push({ callId, toolId: "core.action_batch", value: summary });
  ctx.recordRow({ iteration, decision: "tool_call", callId, toolId: "core.action_batch", evidenceBytes, resultCode: `core.action_batch.${summary.status}`, ...(decision.usage ? { usage: decision.usage } : {}) }, { draftChanged: false });
  if (denied?.next?.kind === "end") return denied.next.result;
  if (denied?.next?.kind === "stalled") {
    if (ctx.input.propagateDecisionErrors) throw denied.next.error;
    return input.controls.failure(ctx.draftSteps, "llm_evidence_loop.repeat_without_progress", ctx.trace, ctx.accounting);
  }
  if (denied?.next?.kind === "recover") return input.recover(denied.next.call);
  return terminal;
}

/** A newly returned declared observation is required; an older retained view cannot certify a new action. */
function currentObservation(ctx: AutomationStudioLlmEvidenceDecisionHandlerContext, viewGroups: AutomationStudioLlmActionBatchControls["viewGroups"], since = 0): AutomationStudioLlmEvidenceEntry | undefined {
  const keys = [...(ctx.input.observedStateKeys ?? []), ...(ctx.input.pageChannel ? [ctx.input.pageChannel.member] : [])];
  const groups = viewGroups(keys);
  for (let index = ctx.evidence.length - 1; index >= since; index -= 1) {
    const entry = ctx.evidence[index]!;
    if (entry.toolId.startsWith("core.") && entry.toolId !== "core.run_node") continue;
    const value = entry.value;
    if (!isObject(value)) continue;
    const present = groups.some(({ holder, members }) => {
      const source = holder === undefined ? value : value[holder];
      return isObject(source) && members.some((member) => Object.hasOwn(source, member));
    });
    if (present) return { callId: entry.callId, toolId: entry.toolId, value: structuredClone(value) };
  }
  return undefined;
}

function isObject(value: JsonValue | undefined): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
