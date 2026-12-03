// Whether the saved Flow's own run in an attempt is the Flow's one judged whole run, so it is proven: what the task keeps
// of it (`../attempt/remember.ts`) and whether it goes into the person's Flow (`../attempt/ending.ts`) both read it here.
//
//   judged yes, and something was sent       proven
//   judged yes over states already shown     the task's result, and no proof: a run that starts in the state the task
//                                            asks for presses nothing, so it shows nothing of the Flow's press (t1130,
//                                            `./states-held.ts`)
//   nothing was sent                         no proof: every step may have been refused as already done, and it is
//                                            judged all the same

import type { AutomationStudioAnswerFirstCompletionState } from "./check.ts";

export function automationStudioAnswerFirstWholeRunYes(run: {
  flowRun?: { wentOut: boolean; judged?: "yes" | "no" | "unsure" } | undefined;
  completion: { state: Pick<AutomationStudioAnswerFirstCompletionState, "statesAlone"> };
}): boolean {
  return run.flowRun?.judged === "yes" && run.flowRun.wentOut && run.completion.state.statesAlone !== true;
}
