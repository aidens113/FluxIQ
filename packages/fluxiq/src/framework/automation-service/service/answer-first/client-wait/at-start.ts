// Whether an attempt waits for a client before it does anything, its one permission question included. A saved Flow it is
// about to run waits only where that Flow acts through the client (`./steps-need-client.ts`). With none to run, the rounds
// look at and act on the target, so they wait, unless there is no money for a round, which ends them by itself.

import type { AutomationStudioAnswerFirstAttemptRun } from "../attempt/index.ts";
import { automationStudioAnswerFirstStepsNeedClient } from "./steps-need-client.ts";
import { automationStudioAnswerFirstClientMissing } from "./waits.ts";

/** `runsFlow`: the attempt is about to run its saved Flow (`../attempt/flow-stage.ts`). */
export function automationStudioAnswerFirstWaitsAtStart(run: Pick<AutomationStudioAnswerFirstAttemptRun, "clients" | "route" | "input">, runsFlow: boolean): boolean {
  if (!automationStudioAnswerFirstClientMissing(run)) return false;
  if (runsFlow && run.route.kind === "use") return automationStudioAnswerFirstStepsNeedClient(run.route.saved.steps, run.input.binding);
  return run.input.creation.purse.ceilingUsd > 0;
}
