// Which recordings the offline engine runs a draft on, and what each is worth.
//
// **What a recording's own result is worth.** The attempt's own, a yes when its result was achieved and confirmed; a saved
// one, a yes when the attempt that made it ended so.
//
// **An attempt that waited part way has a recording for each time it went on** (it was carried on once a client connected, a
// person answered or money was added), and each holds only its own part of the way. None of them can answer a Flow that goes the whole way,
// so each is counted as a part, which the engine says it cannot vouch by (`./engine.ts`), and nothing is repaired to fit it.
//
// **One that sent its target nothing is not counted**: a part that waited at its start for a client to connect, or an attempt
// that never did anything else. There is nothing in it to run a Flow on.

import type { AutomationStudioFlowRecording } from "../../flow-recordings/index.ts";
import type { AutomationStudioAnswerFirstAttemptRun } from "../attempt/index.ts";
import { automationStudioAnswerFirstNotBegun } from "../carry-on/index.ts";
import type { AutomationStudioAnswerFirstOfflineCounted } from "./engine.ts";

type Run = Pick<AutomationStudioAnswerFirstAttemptRun, "attemptId" | "prior" | "input" | "store">;

/** `confirmed`: this attempt's own result was achieved and confirmed. */
export async function automationStudioAnswerFirstOfflineCountedOf(run: Run, stored: readonly AutomationStudioFlowRecording[], current: AutomationStudioFlowRecording | undefined, confirmed: boolean): Promise<AutomationStudioAnswerFirstOfflineCounted[]> {
  const own = current && !stored.some((each) => each.recordingId === current.recordingId) ? [current] : [];
  const all = [...stored, ...own].map((recording) => ({ recording, of: recording === current ? run.attemptId : recording.attemptId }));
  const counted: (AutomationStudioAnswerFirstOfflineCounted & { of: string })[] = [];
  for (const { recording, of } of all) {
    const made = recording === current ? { judgedYes: confirmed, sentNothing: false } : await madeBy(run, of);
    const alone = all.filter((each) => each.of === of).length === 1;
    if (recording !== current && recording.operations.length === 0 && (!alone || made.sentNothing)) continue;
    counted.push({ recording, of, reference: made.judgedYes ? "judged_yes" : "unjudged", current: recording === current });
  }
  return counted.map(({ of, ...each }) => {
    const wentOn = of === run.attemptId && run.prior !== undefined && !automationStudioAnswerFirstNotBegun(run.prior);
    return wentOn || counted.filter((other) => other.of === of).length > 1 ? { ...each, part: true as const } : each;
  });
}

/** How the attempt that made a saved recording ended. One whose row cannot be read, or is gone, vouches for nothing and is not known to have sent nothing. */
async function madeBy(run: Run, attemptId: string): Promise<{ judgedYes: boolean; sentNothing: boolean }> {
  try {
    const made = await run.store.get(run.input.projectId, run.input.flowId, attemptId);
    return { judgedYes: made?.attempt.status === "achieved" && made.result?.label === "confirmed", sentNothing: made?.attempt.liveSteps === 0 };
  } catch {
    return { judgedYes: false, sentNothing: false };
  }
}
