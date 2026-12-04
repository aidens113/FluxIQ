import type { AutomationStudioAnswerFirstAttemptRecord } from "./record.ts";

/**
 * The attempts of one Flow that can still be carried on (`../carry-on/carry-on.ts`, t1131 finding 16): each task's last one
 * there, unless it achieved its task. A later attempt at the same task is what the task goes on with instead.
 */
export function automationStudioAnswerFirstAttemptsGoingOn(attempts: readonly AutomationStudioAnswerFirstAttemptRecord[]): Set<string> {
  const last = new Map(attempts.map(({ attempt }) => [attempt.taskId, attempt]));
  return new Set([...last.values()].filter((attempt) => attempt.status !== "achieved").map((attempt) => attempt.attemptId));
}
