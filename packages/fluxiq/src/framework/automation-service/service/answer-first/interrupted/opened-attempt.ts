// The attempt a piece of work opened, by its id, for whoever started that work and must find the attempt again: a FluxNode
// run whose attempt ended without an answer reads what it kept by this id (t1131 finding 13). An attempt is named as it
// becomes live (`./live-attempts.ts`), a carried-on one under the id it always had, so no start time or Flow is compared.
//
// **Told again once its row is on the record** (`kept`, `../attempt/run-attempt.ts`): from then on a Core that dies under
// it leaves an attempt to carry on, so whoever started the work may note it where it outlives the process (a FluxNode
// run's record, `../../fluxnode/run-store/`). Before that there is nothing to carry on, and nothing is told.

import { AsyncLocalStorage } from "node:async_hooks";

export class AutomationStudioAnswerFirstOpenedAttempt {
  private static readonly frames = new AsyncLocalStorage<AutomationStudioAnswerFirstOpenedAttempt>();

  /** The id of the attempt the work opened, once it has: the first, which is the work's own. */
  attemptId: string | undefined;
  private told = false;

  /** `onKept` hears the work's own attempt once its row is on the record (header). */
  constructor(private readonly onKept?: (attemptId: string) => void) {}

  /** Runs `work`, whose attempt is told to `opened`. */
  static async within<T>(opened: AutomationStudioAnswerFirstOpenedAttempt, work: () => Promise<T>): Promise<T> {
    return await AutomationStudioAnswerFirstOpenedAttempt.frames.run(opened, work);
  }

  /** The attempt that has become live in this work. */
  static named(attemptId: string): void {
    const opened = AutomationStudioAnswerFirstOpenedAttempt.frames.getStore();
    if (opened) opened.attemptId ??= attemptId;
  }

  /** The attempt's row is on the record (header): told once, for the work's own attempt only. */
  static kept(attemptId: string): void {
    const opened = AutomationStudioAnswerFirstOpenedAttempt.frames.getStore();
    if (!opened || opened.told || opened.attemptId !== attemptId) return;
    opened.told = true;
    opened.onKept?.(attemptId);
  }
}
