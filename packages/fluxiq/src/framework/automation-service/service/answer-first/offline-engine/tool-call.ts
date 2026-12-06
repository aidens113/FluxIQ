// One call of `core.run_offline` (t1114, I-7; `runtime/llm/node-tools/offline/`), answered by the
// attempt and never sent to the domain: it touches nothing on the target.
//
// - **Run.** The draft as it stands, or up to step `to`, through the engine (`./check.ts`) against
//   every counted recording; the answer is per recording and per step (`./presented.ts`), and the
//   chat says the engine ran (`./activity.ts`, scope `tool`). It costs nothing past the call that
//   asked: the engine makes no model call (`./zero-calls.ts`).
// - **Replace.** A recording a newer one of the same place makes out of date is deleted, and the
//   reason kept beside the Flow (`recordings.replace`). The old one must be a saved recording of
//   this Flow, and not what is kept so far of the attempt's own; the new one a counted recording of the
//   same place, made later, that holds its run's whole way. The attempt's own recording counts as new:
//   it is saved with the Flow when the attempt ends.
//
// What it answers carries the draft and its recordings as its state, so a call after the draft
// changed is a new call to the loop's repeat guard, and the same call on the same draft is not.
// It goes on the attempt's trail with its answer, as Core's own calls do, so the judge sees it.

import { createHash } from "node:crypto";
import type { JsonObject } from "../../../../../core/index.ts";
import type { AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../../runtime/llm/index.ts";
import { automationStudioResultTrailStepOfCall } from "../../../../../runtime/result-verification/index.ts";
import type { AutomationStudioAnswerFirstOfflineInput, AutomationStudioFlowRecording } from "../../flow-recordings/index.ts";
import type { AutomationStudioAnswerFirstAttemptRun } from "../attempt/index.ts";
import { automationStudioAnswerFirstOfflineActivity } from "./activity.ts";
import { automationStudioAnswerFirstOfflineCheck } from "./check.ts";
import type { AutomationStudioAnswerFirstOfflineRange } from "./contracts.ts";
import { automationStudioAnswerFirstOfflinePresented } from "./presented.ts";

type Run = Parameters<typeof automationStudioAnswerFirstOfflineCheck>[0] & Pick<AutomationStudioAnswerFirstAttemptRun, "trail" | "completion" | "offlineFailedDraft">;

export async function automationStudioAnswerFirstOfflineToolCall(run: Run, call: { callId: string; toolId: string; value: JsonObject }): Promise<AutomationStudioLlmEvidenceToolExecutionResult> {
  const answer = await answered(run, call.value);
  try {
    run.trail.push(automationStudioResultTrailStepOfCall({ callId: call.callId, toolId: call.toolId, value: call.value }, answer));
  } catch {
    /* best-effort: the trail is evidence for a later check, never a reason to lose the call's answer */
  }
  return answer;
}

async function answered(run: Run, value: JsonObject): Promise<AutomationStudioLlmEvidenceToolExecutionResult> {
  const offline = run.input.offline;
  if (!offline) return refused(run, undefined, "offline_engine.unavailable", "The offline engine is not available to this task.");
  if (!offline.settings.offlineEngine.value) return refused(run, offline, "offline_engine.off", `The offline engine is turned off (set by ${offline.settings.offlineEngine.setBy}).`);
  const replace = value.replace;
  if (replace !== undefined) return await replaced(run, offline, replace);
  const range = rangeOf(value);
  if (typeof range === "string") return refused(run, offline, "offline_engine.invalid_range", range);
  const checked = await automationStudioAnswerFirstOfflineCheck(run, offline, { confirmed: run.completion.state.achieved === true, ...(range ? { range } : {}), started: () => automationStudioAnswerFirstOfflineActivity({ phase: "started", scope: "tool" }) });
  if (checked.kind !== "ran") {
    const note = checked.kind === "nothing" ? checked.note : checked.cause;
    automationStudioAnswerFirstOfflineActivity({ phase: "ended", scope: "tool", note, ...(checked.kind === "failed" ? { failed: true } : {}) });
    return refused(run, offline, checked.kind === "nothing" ? "offline_engine.nothing_to_run" : "offline_engine.cannot_run", note);
  }
  if (!range && checked.report.verdict === "passed") run.offlineFailedDraft = undefined;
  automationStudioAnswerFirstOfflineActivity({ phase: "ended", scope: "tool", report: checked.report });
  return { kind: "llm_evidence_tool_execution", evidence: { ok: true, ...automationStudioAnswerFirstOfflinePresented(checked.report, checked.viewChars) }, effectApplied: false, stateDigests: await stateOf(run, offline) };
}

async function replaced(run: Run, offline: AutomationStudioAnswerFirstOfflineInput, replace: unknown): Promise<AutomationStudioLlmEvidenceToolExecutionResult> {
  const { projectId, flowId } = run.input;
  if (!isObject(replace) || typeof replace.old !== "string" || typeof replace.new !== "string" || typeof replace.why !== "string" || !replace.why.trim()) return refused(run, offline, "offline_engine.invalid_replace", "replace needs old, new and why, each as text.");
  const current = offline.currentRecording();
  const stored = (await offline.recordings.list(projectId, flowId)).filter((each) => each.recordingId !== current?.recordingId);
  const counted: readonly AutomationStudioFlowRecording[] = [...stored, ...(current ? [current] : [])];
  const old = stored.find((each) => each.recordingId === replace.old);
  const newer = counted.find((each) => each.recordingId === replace.new);
  if (!old) return refused(run, offline, "offline_engine.unknown_recording", `${replace.old} is not a saved recording of this Flow.`);
  if (!newer || newer.recordingId === old.recordingId) return refused(run, offline, "offline_engine.unknown_recording", `${replace.new} is not another recording of this Flow.`);
  if (newer.way === "cut" || (newer !== current && newer.way !== "whole")) return refused(run, offline, "offline_engine.part_recording", "A recording can only be replaced by one that holds its run's whole way.");
  if (newer.place !== old.place) return refused(run, offline, "offline_engine.other_place", "A recording can only be replaced by a recording of the same place.");
  if (newer.at < old.at) return refused(run, offline, "offline_engine.not_newer", "A recording can only be replaced by a newer one.");
  const before = await stateOf(run, offline);
  await offline.recordings.replace(projectId, flowId, old.recordingId, newer.recordingId, replace.why.trim());
  run.offlineFailedDraft = undefined;
  const after = await stateOf(run, offline);
  return { kind: "llm_evidence_tool_execution", evidence: { ok: true, replaced: { old: old.recordingId, new: newer.recordingId }, said: `Recording ${old.recordingId} was deleted, and why is kept beside the Flow.` }, effectApplied: false, stateDigests: { before: before.before, after: after.after } };
}

/** The steps the answer covers, or what is wrong with them. */
function rangeOf(value: JsonObject): AutomationStudioAnswerFirstOfflineRange | undefined | string {
  const { from, to } = value;
  for (const [name, each] of [["from", from], ["to", to]] as const) if (each !== undefined && (typeof each !== "number" || !Number.isSafeInteger(each) || each < 1)) return `${name} must be a step number, from 1.`;
  if (typeof from === "number" && typeof to === "number" && from > to) return "from must not come after to.";
  if (from === undefined && to === undefined) return undefined;
  return { ...(typeof from === "number" ? { from } : {}), ...(typeof to === "number" ? { to } : {}) };
}

async function refused(run: Run, offline: AutomationStudioAnswerFirstOfflineInput | undefined, code: string, said: string): Promise<AutomationStudioLlmEvidenceToolExecutionResult> {
  return { kind: "llm_evidence_tool_execution", evidence: { ok: false, code, said }, effectApplied: false, resultCode: code, stateDigests: await stateOf(run, offline) };
}

/** The draft and the recordings it is run on, as the call's state (header). */
async function stateOf(run: Run, offline: AutomationStudioAnswerFirstOfflineInput | undefined): Promise<{ before: string; after: string }> {
  let recordings: readonly string[] = [];
  try {
    recordings = offline ? [...(await offline.recordings.list(run.input.projectId, run.input.flowId)).map((each) => each.recordingId), offline.currentRecording()?.recordingId ?? ""] : [];
  } catch {
    recordings = ["unreadable"];
  }
  const digest = createHash("sha256").update(JSON.stringify({ steps: run.steps, recordings })).digest("hex").slice(0, 32);
  return { before: digest, after: digest };
}

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
