import { automationStudioAttemptActSeed } from "../../../../../runtime/answer-first/act-record/index.ts";
import { automationStudioAnswerFirstActsDoneWhole } from "./acts-done-whole.ts";
import type { AutomationStudioAnswerFirstTaskMemory } from "./memory.ts";

/**
 * Whether a later attempt of the task would read what `attemptId` holds for a judge (`../held-evidence/`, t1131 B-5): its
 * before reading and what its acts landed with go to the attempt that carries its acts, by its id (`../attempt/opening.ts`,
 * `seedOf`). Undefined where the task knows no such attempt.
 *
 *   its record is a caller's scope's      it hands on until every act that stood was done in an achieved attempt, as the
 *                                         scope is named (`./named-attempts.ts`): that execution carries its acts to nothing.
 *   its record is the task's own          it hands on where the record seeds a later attempt: an act of it stood. Where a
 *                                         Run again set earlier acts aside beside it, the seed is of no one attempt, and
 *                                         none is read by its id.
 *   the task holds another's record       the last attempt may still hand on the record its Flow keeps (`seedOf`'s last
 *                                         resort), so it is taken to; an earlier attempt hands on nothing.
 */
export function automationStudioAnswerFirstHandsOn(memory: AutomationStudioAnswerFirstTaskMemory, attemptId: string): boolean | undefined {
  const scoped = Object.values(memory.actsByScope ?? {}).filter((acts) => acts.attemptId === attemptId);
  if (scoped.length > 0) return scoped.some((acts) => !automationStudioAnswerFirstActsDoneWhole(acts));
  const own = memory.acts?.attemptId === attemptId ? memory.acts : undefined;
  if (own) return own.earlier === undefined && automationStudioAttemptActSeed({ data: own.data }) !== undefined;
  if (!memory.attempts.some((attempt) => attempt.attemptId === attemptId)) return undefined;
  return memory.attempts.at(-1)?.attemptId === attemptId;
}
