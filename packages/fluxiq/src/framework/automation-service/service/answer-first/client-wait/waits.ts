// When an attempt has nothing to see or act through: its runtime acts through clients and none is connected. Nothing it
// could do from here reaches the result, and a model told so can only try again, so it waits for the person who can
// connect one (`../attempt/rounds.ts`), and no model is asked until then.

import type { AutomationStudioAnswerFirstAttemptRun } from "../attempt/index.ts";

type Run = { clients?: AutomationStudioAnswerFirstAttemptRun["clients"] };

/** Whether no client the attempt could act through is connected now. Never, for a runtime that needs none. */
export function automationStudioAnswerFirstClientMissing(run: Run): boolean {
  return run.clients !== undefined && !run.clients.connected();
}
