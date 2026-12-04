import type { AutomationStudioAnswerFirstTaskActs } from "./task-acts.ts";

/** Its attempt achieved its task: every act that stood is marked so (`runtime/answer-first/act-record/done-in-achieved.ts`). */
export function automationStudioAnswerFirstActsDoneWhole(acts: AutomationStudioAnswerFirstTaskActs): boolean {
  return acts.data.acts.every((act) => act.doneInAchieved === true || (act.state !== "landed" && act.state !== "may_have_landed"));
}
