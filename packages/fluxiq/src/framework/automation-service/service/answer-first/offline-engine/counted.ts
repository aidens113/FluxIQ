// Which recordings the offline engine runs a draft on, and what each is worth.
//
// **What a recording's own result is worth.** The attempt's own, a yes when its result was achieved and confirmed; a saved
// one, a yes when the attempt that made it ended so.
//
// **An attempt has one recording, and only a whole one can answer a Flow that goes the whole way** (`../../flow-recordings/`).
// The attempt's own is one it has not ended yet, so it is run as it stands, what it did before it waited joined to it.
// A saved one whose attempt never reached its result, and any that lacks something its attempt did, is counted as the
// part it is, which the engine says it cannot vouch by (`./engine.ts`): nothing is run on it and nothing repaired to fit it.

import type { AutomationStudioFlowRecording } from "../../flow-recordings/index.ts";
import type { AutomationStudioAnswerFirstAttemptRun } from "../attempt/index.ts";
import type { AutomationStudioAnswerFirstOfflineCounted } from "./engine.ts";

type Run = Pick<AutomationStudioAnswerFirstAttemptRun, "input" | "store">;

/** `confirmed`: this attempt's own result was achieved and confirmed. */
export async function automationStudioAnswerFirstOfflineCountedOf(run: Run, stored: readonly AutomationStudioFlowRecording[], current: AutomationStudioFlowRecording | undefined, confirmed: boolean): Promise<AutomationStudioAnswerFirstOfflineCounted[]> {
  const counted: AutomationStudioAnswerFirstOfflineCounted[] = [];
  for (const recording of stored) {
    // What is kept of the attempt's own so far is in its own, as it stands.
    if (recording.recordingId === current?.recordingId) continue;
    const { way } = recording;
    counted.push({ recording, reference: await judgedYes(run, recording.attemptId) ? "judged_yes" : "unjudged", current: false, ...(way === "whole" ? {} : { part: way === "cut" ? "cut" as const : "unfinished" as const }) });
  }
  if (current !== undefined) counted.push({ recording: current, reference: confirmed ? "judged_yes" : "unjudged", current: true, ...(current.way === "cut" ? { part: "cut" as const } : {}) });
  return counted;
}

/** Whether the attempt that made a saved recording ended confirmed. One whose row cannot be read, or is gone, vouches for nothing. */
async function judgedYes(run: Run, attemptId: string): Promise<boolean> {
  try {
    const made = await run.store.get(run.input.projectId, run.input.flowId, attemptId);
    return made?.attempt.status === "achieved" && made.result?.label === "confirmed";
  } catch {
    return false;
  }
}
