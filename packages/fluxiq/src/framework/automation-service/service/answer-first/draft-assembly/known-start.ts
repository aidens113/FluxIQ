// A known start that was never run is not part of the Flow the attempt made (t1125, item 2).
//
// **The failure this closes.** An attempt on a Flow whose earlier steps were saved under another task (the `build` route's
// `related`, `../route/route-type.ts`) starts with those steps in its draft as "a known start only, never run"
// (`../attempt/round-note.ts`). Where the attempt explored on its own and never ran them, they stayed in the draft as the
// model's word beside the steps it made, so the Flow run whole did the work twice: the Flow's recording, run through the
// offline engine, bought the same thing twice. The engine caught it and a repair took it out; the draft should never have
// held it.
//
// **The rule.** Of the steps the attempt started with, one that is still where it was seeded is a step no call of this
// attempt ran: a rerun takes the place of the step it runs and leaves that one withdrawn (`replacedBy`). Such a step is
// left out of the Flow, as a paging loop's own work done by hand is (`./assembled.ts`). It applies to a known start only.
// A saved Flow's own steps (`use`, `repair`) are the Flow whether or not they ran again: the run that follows them, or the
// repair, is what judges them.
//
// Pure: a copy in the same order, the input untouched.

import { automationStudioFlowDraftStepCopy, automationStudioFlowDraftStepId, type AutomationStudioFlowDraftStep } from "../../../../../runtime/flow-authoring/draft/index.ts";
import type { AutomationStudioAnswerFirstAttemptRun } from "../attempt/index.ts";

/** The steps with the known start's unrun steps left out (header). */
export function automationStudioAnswerFirstWithoutUnrunKnownStart(run: Partial<Pick<AutomationStudioAnswerFirstAttemptRun, "route" | "startedWith">>, steps: readonly AutomationStudioFlowDraftStep[]): AutomationStudioFlowDraftStep[] {
  // A run that holds no route (a draft assembled outside an attempt's opening) started from nothing, so nothing is a known start.
  if (run.route?.kind !== "build" || !run.route.related) return [...steps];
  const known = new Set((run.startedWith ?? []).map(automationStudioFlowDraftStepId));
  return steps.map((step) => (known.has(automationStudioFlowDraftStepId(step)) && step.disposition === "kept" && step.replacedBy === undefined ? { ...automationStudioFlowDraftStepCopy(step), disposition: "dropped" as const } : step));
}
