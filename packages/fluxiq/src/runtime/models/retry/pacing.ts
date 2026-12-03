// What one run's waits for a failing model share: how a wait is slept, the
// signal that ends it, and what has to outlive one call or one round, so that a
// model failing the same way again is waited for longer and never from the start.
//
// Set around a run's model work (`within`). A call made outside one sleeps in
// real time under its own signal and counts for itself (`./wait.ts`).

import { AsyncLocalStorage } from "node:async_hooks";

export type AutomationStudioLlmModelPacingPorts = {
  /** Sleeps, or resolves early when the signal aborts. Absent, real time. */
  readonly sleep?: ((milliseconds: number, signal?: AbortSignal) => Promise<void>) | undefined;
  /** Ends every wait of the run: a person's Stop, the run cancelled, Core closing. */
  readonly signal?: AbortSignal | undefined;
  /** Told each wait as it starts, so a clock that measures only the work can leave it out. */
  readonly waiting?: ((milliseconds: number) => void) | undefined;
};

export class AutomationStudioLlmModelPacing {
  private static readonly frames = new AsyncLocalStorage<AutomationStudioLlmModelPacing>();

  /** Replies in a row that arrived and could not be used. A usable one puts it back to nothing (`answered`). */
  unusableInARow = 0;
  /** Usable answers so far: what a round compares to know whether it got one. */
  answers = 0;

  constructor(readonly ports: AutomationStudioLlmModelPacingPorts = {}) {}

  /** The run's pacing, inside one. */
  static current(): AutomationStudioLlmModelPacing | undefined {
    return AutomationStudioLlmModelPacing.frames.getStore();
  }

  /** Runs `work` under `pacing`. */
  static async within<T>(pacing: AutomationStudioLlmModelPacing, work: () => Promise<T>): Promise<T> {
    return await AutomationStudioLlmModelPacing.frames.run(pacing, work);
  }

  /** Runs `work` as the run around it waits, also telling `waiting` of each wait made inside. */
  static async observing<T>(waiting: (milliseconds: number) => void, work: () => Promise<T>): Promise<T> {
    const outer = AutomationStudioLlmModelPacing.current()?.ports ?? {};
    const told = (milliseconds: number): void => {
      outer.waiting?.(milliseconds);
      waiting(milliseconds);
    };
    return await AutomationStudioLlmModelPacing.within(new AutomationStudioLlmModelPacing({ ...outer, waiting: told }), work);
  }

  /** A usable answer came: the next failure waits from the start of the schedule. */
  answered(): void {
    this.answers += 1;
    this.unusableInARow = 0;
  }
}
