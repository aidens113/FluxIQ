// "Add budget and carry on": the decision a carry-on makes, and what a carried-on attempt holds while it
// goes on (its opening and its scope). There is no endpoint for the press (t1114): a client resumes the
// FluxNode run the attempt ended in with added budget, and the FluxNode service launches that run inside this
// decision's scope (`../../fluxnode/carry-on/`, t1114 B14), so the same attempt goes on rather than a fresh one.
export type { AutomationStudioAnswerFirstCarryOnAnswer, AutomationStudioAnswerFirstCarryOnRefusedCode } from "./answer.ts";
export { automationStudioAnswerFirstAttemptActs } from "./attempt-acts.ts";
export { automationStudioAnswerFirstCarriedOpening, type AutomationStudioAnswerFirstCarriedOpening } from "./carried-opening.ts";
export { automationStudioAnswerFirstCarryOn } from "./carry-on.ts";
export { automationStudioAnswerFirstCarryOnScope, type AutomationStudioAnswerFirstCarryOnHold } from "./hold.ts";
export { automationStudioAnswerFirstLeftAt } from "./left-at.ts";
export { automationStudioAnswerFirstNotBegun } from "./not-begun.ts";
export type { AutomationStudioAnswerFirstAttemptPrior } from "./prior.ts";
export { AUTOMATION_STUDIO_ANSWER_FIRST_CARRY_ON_REFUSED_WORDS } from "./refused-words.ts";
