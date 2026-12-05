// What the draft keeps of whether a call's act took effect, where its answer never came (t1142).
//
// A host answers a lasting act whose answer was lost `resultReason: "outcome_uncertain"`, and says `effectApplied: false`
// and `proposes: false` beside it, since it cannot say the act worked (`../../../answer-first/act-record/gate/read-answer.ts`).
// Read as it stands, the draft took that for an act that did not work: out of the Flow, and never put back in, since
// nothing in the attempt made it again (a lasting act whose effect is unknown is never made a second time). A task
// whose one act was that one then had no step: its completion was turned down for a Flow with nothing in it, and every
// later run explored again. So the step is an act whose effect is not known: one of the Flow's steps, as an act that
// worked is, and never called a failure. Whether it landed is the act record's to say, as it always was, and the
// attempt's result is judged on that. Made again after a read showed it had not landed, the second is a copy of the
// first, and the Flow keeps one (`../../../flow-authoring/draft/compose/`, rule 5).

import type { AutomationStudioLlmEvidenceToolExecutionResult } from "../tool-execution.ts";

/** The reason a host answers an act whose outcome it could not learn. */
const UNCERTAIN = "outcome_uncertain";

/**
 * What the draft's step says of a call's effect: `effectApplied` as the call answered, and, for an act whose answer was
 * lost, no word on whether it applied and `proposes: true` (header). `effect` is the call's own (`../call-record.ts`).
 */
export function automationStudioLlmEvidenceDraftEffect(effect: "observe" | "mutate", execution: Pick<AutomationStudioLlmEvidenceToolExecutionResult, "effectApplied" | "resultReason">): { effectApplied?: boolean; proposes?: true } {
  if (effect === "mutate" && execution.resultReason === UNCERTAIN && execution.effectApplied !== true) return { proposes: true };
  return { effectApplied: execution.effectApplied };
}
