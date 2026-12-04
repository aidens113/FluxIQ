// The attempt a piece of work opened, by its id, for whoever started that work and must find the attempt again: a FluxNode
// run whose attempt ended without an answer reads what it kept by this id (t1131 finding 13). An attempt is named as it
// becomes live (`./live-attempts.ts`), a carried-on one under the id it always had, so no start time or Flow is compared.

import { AsyncLocalStorage } from "node:async_hooks";

export class AutomationStudioAnswerFirstOpenedAttempt {
  private static readonly frames = new AsyncLocalStorage<AutomationStudioAnswerFirstOpenedAttempt>();

  /** The id of the attempt the work opened, once it has: the first, which is the work's own. */
  attemptId: string | undefined;

  /** Runs `work`, whose attempt is told to `opened`. */
  static async within<T>(opened: AutomationStudioAnswerFirstOpenedAttempt, work: () => Promise<T>): Promise<T> {
    return await AutomationStudioAnswerFirstOpenedAttempt.frames.run(opened, work);
  }

  /** The attempt that has become live in this work. */
  static named(attemptId: string): void {
    const opened = AutomationStudioAnswerFirstOpenedAttempt.frames.getStore();
    if (opened) opened.attemptId ??= attemptId;
  }
}
