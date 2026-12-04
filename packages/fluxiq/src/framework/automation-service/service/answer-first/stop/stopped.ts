// Whether a person, or the program running it, has stopped an attempt, however the Stop came: the build's cancellation, or
// their answer to a check or a held run. A service that closes cancels the attempt too and is no Stop: it stops where it
// stands, with no ending (`../attempt/run-attempt.ts`).

import type { AutomationStudioAnswerFirstAttemptRun } from "../attempt/index.ts";

export function automationStudioAnswerFirstStopped(run: AutomationStudioAnswerFirstAttemptRun): boolean {
  return run.input.cancellation.signal()?.aborted === true || run.personEnded === "stopped" || run.personEnded === "cancelled" || run.controlStopped === true;
}
