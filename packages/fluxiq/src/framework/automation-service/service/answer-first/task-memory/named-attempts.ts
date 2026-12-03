import type { AutomationStudioAnswerFirstTaskActs } from "./task-acts.ts";
import type { AutomationStudioAnswerFirstTaskMemory } from "./memory.ts";

/**
 * The attempts a task can still go on from (t1131 findings 10 and 16): its last one, which is the one carried on
 * (`../carry-on/carry-on.ts`), and those whose acts its next attempt carries (`../attempt/opening.ts`). A scope's execution
 * that achieved its task carries its acts to nothing.
 */
export function automationStudioAnswerFirstNamedAttempts(memory: AutomationStudioAnswerFirstTaskMemory): Set<string> {
  const last = memory.attempts.at(-1)?.attemptId;
  const scoped = Object.values(memory.actsByScope ?? {}).filter((acts) => !doneWhole(acts)).map((acts) => acts.attemptId);
  return new Set([...(last === undefined ? [] : [last]), ...(memory.acts ? [memory.acts.attemptId] : []), ...scoped]);
}

/** Its attempt achieved its task: every act that stood is marked so (`runtime/answer-first/act-record/done-in-achieved.ts`). */
function doneWhole(acts: AutomationStudioAnswerFirstTaskActs): boolean {
  return acts.data.acts.every((act) => act.doneInAchieved === true || (act.state !== "landed" && act.state !== "may_have_landed"));
}
