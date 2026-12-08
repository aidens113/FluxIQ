// The offline engine after the draft (t1114, I-7; user, 2026-11-30: "One live exploration, then
// simulation"; "run the flow in the offline engine with every previous state recording, see
// results, fix problems seen in offline engine, and try again till it works or something else
// stops model").
//
// Once the rounds have ended on an attempt that explored or repaired, the draft is run against
// every counted recording (`./check.ts`). Where it fails on any, a repair turn is told the gaps,
// the model edits the draft (and may check its fix with `core.run_offline`), and the engine runs
// again: until no recording fails, or the purse, a person's Stop or loop detection ends it. No
// count of tries or turns ends it.
//
// **When it does not run, it says so, and only one case fails the attempt.**
// - A saved Flow that ran to its end with nothing to repair explored nothing: the engine is
//   skipped, and the attempt is exactly what it was (`explored: false`).
// - No offline input, the engine turned off, nothing to run on, or a person's Stop: the attempt
//   carries on, and a plain note says which (the setting and who set it, or why).
// - A person's Stop while the engine is on a recording: that check says nothing of the Flow, whatever it answers or throws, and
//   the note says it did not finish. Carrying the task on checks the Flow whole.
// - Recordings exist and the engine cannot run the Flow on them: the attempt fails with the cause
//   (`failure`), once its answer is safe (`../attempt/run-attempt.ts`).
//
// **Only a result can be repaired.** A repair turn goes on from a result the attempt reached
// (`achieved`, or a caller's `taken_unverified`); a budget-out or a check a person must clear is
// checked and reported, never repaired. A repair turn never takes back the result: the attempt's
// ending stays what the rounds made it.
//
// **Loop detection.** A repair that hands back the same draft failing the same way is a repeat:
// the next turn is told so and to take another way; the same repeat after that ends the repair.

import type { AutomationStudioTaskAttemptSimulation } from "@fluxiq/contracts/automation";
import type { JsonObject } from "../../../../../core/index.ts";
import type { AutomationStudioAnswerFirstOfflineInput } from "../../flow-recordings/index.ts";
import type { AutomationStudioAnswerFirstRoundsEnding } from "../attempt/index.ts";
import { automationStudioAnswerFirstOfflineActivity } from "./activity.ts";
import type { AutomationStudioAnswerFirstOfflineChecked } from "./check.ts";
import type { AutomationStudioAnswerFirstOfflineReport } from "./contracts.ts";
import { automationStudioAnswerFirstOfflinePresented } from "./presented.ts";

export type AutomationStudioAnswerFirstOfflineStageInput = {
  offline: AutomationStudioAnswerFirstOfflineInput | undefined;
  /** The rounds ran: the attempt explored or repaired. */
  explored: boolean;
  ending: AutomationStudioAnswerFirstRoundsEnding;
  stopped(): boolean;
  /** What the person refused that the task needs, in words, where they did: a stop that followed is said as that refusal. */
  declined?(): string | undefined;
  /** The purse can pay for no more. */
  purseOut(): boolean;
  /** The engine over the draft as it stands (`./check.ts`); `started` as the engine starts, never where there is nothing to run. */
  check(started: () => void): Promise<AutomationStudioAnswerFirstOfflineChecked>;
  /** One repair turn told `note`. */
  repair(note: JsonObject): Promise<unknown>;
  /** The draft as it stands, as a key. */
  draftKey(): string;
};

export type AutomationStudioAnswerFirstOfflineStageResult = {
  /** The attempt's `simulation` slot; absent where the engine was skipped. */
  simulation?: AutomationStudioTaskAttemptSimulation | undefined;
  /** Why the attempt fails: recordings exist and the engine could not run the Flow on them. */
  failure?: string | undefined;
  /** True when the Flow's own recording was refused (`not_run`), so the attempt cannot end `achieved` or promote `way: "whole"`. */
  refusedRecording?: true | undefined;
  report?: AutomationStudioAnswerFirstOfflineReport | undefined;
};

const NOT_RUN: AutomationStudioTaskAttemptSimulation = Object.freeze({ verdict: "not_run", flags: 0 });
const REPAIRABLE: ReadonlySet<AutomationStudioAnswerFirstRoundsEnding> = new Set(["achieved", "taken_unverified"]);

const REPAIR_SAID = "The Flow you drafted was run in the offline engine against every recording kept for it, and it failed on some. Each failed step says why. Edit the draft to fix them, then call core.run_offline to check the fix before you finish. Act on the target again only if no recording holds what the fix needs.";
const STOPPED_CHECKING = "You stopped the task while the Flow was being checked against its recordings, so that check did not finish.";
const STOPPED_REPAIRING = "You stopped the task, so what the offline check found was not repaired.";
const STEER_SAID = "This is the same draft failing the same way as before your last turn: take a different way to fix it.";

export async function automationStudioAnswerFirstOfflineAfterDraft(input: AutomationStudioAnswerFirstOfflineStageInput): Promise<AutomationStudioAnswerFirstOfflineStageResult> {
  if (!input.explored) return {};
  const { offline } = input;
  if (!offline) return notRun("The offline engine was not run: this attempt was given no offline input.", false);
  if (!offline.settings.offlineEngine.value) return notRun(`The offline engine is turned off (set by ${offline.settings.offlineEngine.setBy}), so the Flow was not checked against its recordings.`);
  if (input.stopped() || input.ending === "stopped_by_person") {
    const refused = input.declined?.();
    return notRun(refused === undefined ? "You stopped the task, so the Flow was not checked against its recordings." : `${refused} The task stopped there, so the Flow was not checked against its recordings.`);
  }
  // The attempt is not over: the Flow it ends with is checked when it is carried on (`../client-wait/`).
  if (input.ending === "waiting_for_client") return notRun("The task is waiting for a client to connect, so the Flow was not checked against its recordings yet. It is checked once the task is carried on.");
  const seen = new Set<string>();
  const steered = new Set<string>();
  for (;;) {
    let checked: AutomationStudioAnswerFirstOfflineChecked;
    try {
      checked = await input.check(() => automationStudioAnswerFirstOfflineActivity({ phase: "started", scope: "after_draft" }));
    } catch (error) {
      if (!input.stopped()) throw error;
      return notRun(STOPPED_CHECKING);
    }
    // Cut short by the Stop, so whatever it answered is of a run that did not finish (header).
    if (input.stopped()) return notRun(STOPPED_CHECKING);
    if (checked.kind === "nothing") return notRun(checked.note);
    if (checked.kind === "failed") return failed(checked.cause);
    const { report } = checked;
    if (report.notRun > 0) {
      const reasons = report.recordings.filter((each) => each.status === "not_run").map((each) => {
        const why = each.why ?? "no reason given";
        return `${each.recordingId}: ${/[.!?]$/u.test(why) ? why : `${why}.`}`;
      });
      return failed(`The offline engine could not run the Flow on ${report.notRun} of its recordings: ${reasons.join(" ")}`, true);
    }
    automationStudioAnswerFirstOfflineActivity({ phase: "ended", scope: "after_draft", report });
    const simulation = { verdict: report.verdict, flags: report.flags };
    if (report.failed === 0) return { simulation, report };
    const left = leftReason(input);
    if (left) return said({ simulation, report }, left);
    const key = `${input.draftKey()}\u0000${failures(report)}`;
    const steer = seen.has(key);
    if (steer && steered.has(key)) return said({ simulation, report }, "The same Flow kept failing the same way, even after a different way was asked for, so the offline repair stopped. The result stands as it was found.");
    if (steer) steered.add(key);
    seen.add(key);
    const failingSteps = failingStepDetails(report);
    const summaryText = failingSteps.map(formatFailingStep).join("; ");
    const repairNote = summaryText
      ? `${REPAIR_SAID} Failed: ${summaryText}. Calling complete without editing the draft will be refused (answer_first.offline_failed_unchanged).`
      : REPAIR_SAID;
    try {
      const outcome = await input.repair({
        offlineCheck: {
          said: repairNote,
          ...(failingSteps.length ? { failingSteps } : {}),
          result: automationStudioAnswerFirstOfflinePresented(report, checked.viewChars),
          ...(steer ? { repeated: STEER_SAID } : {})
        }
      });
      if (outcome && typeof outcome === "object" && (outcome as { unchangedStop?: boolean }).unchangedStop === true) {
        return said({ simulation, report }, "The same Flow kept failing the same way with no draft change, so the offline repair stopped. The result stands as it was found.");
      }
    } catch (error) {
      if (!input.stopped()) throw error;
    }
    // Stopped as it was repaired: what the last whole check found is what is known of the Flow, and it is not checked again.
    if (input.stopped()) return said({ simulation, report }, STOPPED_REPAIRING);
  }
}

/** Why a failure is not repaired now, or nothing where a repair turn may run. */
function leftReason(input: AutomationStudioAnswerFirstOfflineStageInput): string | undefined {
  if (!REPAIRABLE.has(input.ending)) return "The task did not reach its result, so what the offline check found was not repaired.";
  if (input.purseOut()) return "The money for this task is spent, so what the offline check found was not repaired.";
  return undefined;
}

/** Every failing recording and step, as a key: the same failures are the same key. */
function failures(report: AutomationStudioAnswerFirstOfflineReport): string {
  return report.recordings.filter((each) => each.status === "failed").map((each) => `${each.recordingId}:${each.steps.filter((step) => step.status === "failed").map((step) => `${step.step}=${step.code ?? ""}:${step.why ?? ""}`).join(",")}:${each.why ?? ""}`).join("|");
}

function failingStepDetails(report: AutomationStudioAnswerFirstOfflineReport): JsonObject[] {
  const details: JsonObject[] = [];
  const seen = new Set<string>();
  for (const recording of report.recordings) {
    if (recording.status !== "failed") continue;
    for (const step of recording.steps) {
      if (step.status !== "failed") continue;
      const dedupeKey = `${step.step}\u0000${step.actionId ?? ""}\u0000${step.code ?? ""}\u0000${step.target ?? ""}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      details.push({
        recording: recording.recordingId,
        step: step.step,
        ...(step.label ? { label: step.label } : {}),
        ...(step.actionId ? { actionId: step.actionId } : {}),
        ...(step.target ? { target: step.target } : {}),
        ...(step.code ? { code: step.code } : {}),
        ...(step.why ? { why: step.why } : {})
      });
    }
  }
  return details;
}

function formatFailingStep(entry: JsonObject): string {
  const stepNum = typeof entry.step === "number" ? `step ${entry.step}` : "a step";
  const action = typeof entry.actionId === "string" ? entry.actionId : typeof entry.label === "string" ? entry.label : undefined;
  const target = typeof entry.target === "string" ? entry.target : undefined;
  const actionText = action ? ` (${action}${target && !action.includes(target) ? `: ${target}` : ""})` : target ? ` (${target})` : "";
  const code = typeof entry.code === "string" ? `: ${entry.code}` : "";
  const why = typeof entry.why === "string" ? ` - ${entry.why}` : "";
  return `${stepNum}${actionText}${code}${why}`;
}

/** A plain note of why the engine did not run; the slot says `not_run` where the attempt had an engine to run (`slot`). */
function notRun(note: string, slot = true): AutomationStudioAnswerFirstOfflineStageResult {
  automationStudioAnswerFirstOfflineActivity({ phase: "ended", scope: "after_draft", note });
  return slot ? { simulation: NOT_RUN } : {};
}

function failed(cause: string, refusedRecording?: true): AutomationStudioAnswerFirstOfflineStageResult {
  automationStudioAnswerFirstOfflineActivity({ phase: "ended", scope: "after_draft", note: cause, failed: true });
  return { simulation: NOT_RUN, failure: cause, ...(refusedRecording ? { refusedRecording: true } : {}) };
}

function said(result: AutomationStudioAnswerFirstOfflineStageResult, note: string): AutomationStudioAnswerFirstOfflineStageResult {
  automationStudioAnswerFirstOfflineActivity({ phase: "ended", scope: "after_draft", note });
  return result;
}
