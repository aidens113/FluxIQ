// One answer-first attempt, and the seams its callers need: its ceiling, the answer on a Stop, and
// how it waits. Its rounds and ending are its own.
export { automationStudioAnswerFirstCeilingUsd } from "./ceiling.ts";
export { automationStudioAnswerFirstSaveDraft } from "./draft-save.ts";
export type { AutomationStudioAnswerFirstAttemptInput } from "./contracts.ts";
export { automationStudioAnswerFirstAttemptPorts, type AutomationStudioAnswerFirstAttemptPorts } from "./ports.ts";
export { automationStudioAnswerFirstModelServiceWait, automationStudioAnswerFirstSay } from "./say.ts";
// The run's inputs by name, shown to the model so it binds a step to one (t1144).
export { automationStudioAnswerFirstInputsEntry } from "./inputs-entry.ts";
export { runAutomationStudioAnswerFirstAttempt } from "./run-attempt.ts";
export { automationStudioAnswerFirstAnswerOnStop } from "../stop/index.ts";
export { automationStudioAnswerFirstTaskWords } from "./task-words.ts";
export { automationStudioAnswerFirstCallChain } from "./call-chain.ts";
// What the task keeps of an ending, the done mark with it: tested with the record's writer and the task's memory (`../tests/done-mark.test.ts`, t1124).
export { automationStudioAnswerFirstRemember } from "./remember.ts";
// What the offline engine reads of an attempt as it runs, and how the rounds ended (`../offline-engine/`).
export type { AutomationStudioAnswerFirstAttemptRun } from "./state.ts";
export type { AutomationStudioAnswerFirstRoundsEnding } from "./rounds.ts";
