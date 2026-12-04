import { automationStudioAnswerFirstLeftAt, type AutomationStudioAnswerFirstAttemptPrior } from "../carry-on/index.ts";
import { automationStudioAnswerFirstStandIn, type AutomationStudioAnswerFirstStandInRun } from "../flow-run/index.ts";

/**
 * The saved step the attempt's Flow stopped at leaves the draft where the attempt put its fix in the Flow
 * (`../flow-run/stand-in.ts`): where its own run stopped, or where the run of an earlier part of it did (`../carry-on/left-at.ts`).
 * Before the offline engine's check as well as the ending, since the Flow checked is the Flow saved; a second time changes nothing.
 */
export function automationStudioAnswerFirstStandInOf(run: AutomationStudioAnswerFirstStandInRun & { prior?: AutomationStudioAnswerFirstAttemptPrior | undefined }): void {
  const standIn = { flowRun: run.flowRun ?? automationStudioAnswerFirstLeftAt(run.prior, run.startedWith), startedWith: run.startedWith, steps: run.steps, forwardPassed: run.forwardPassed };
  if (automationStudioAnswerFirstStandIn(standIn)) run.steps = standIn.steps;
}
