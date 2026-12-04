// What one run's waits for a failing model share: how a wait is slept, the
// signal that ends it, and what has to outlive one call or one round, so that a
// model failing the same way again is waited for longer and never from the start.
//
// Set around a run's model work (`within`). A call made outside one sleeps in
// real time under its own signal and counts for itself (`./wait.ts`).

import { AsyncLocalStorage } from "node:async_hooks";
import { AutomationStudioLlmRunAsks } from "./asks.ts";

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

  /** The run whose waits these are: one for all the work done inside it, observed or not (`observing`), so what is counted for the run is counted once. */
  readonly run: AutomationStudioLlmModelPacing;
  /** What the run's asks have come to, for every one of them. */
  readonly asks: AutomationStudioLlmRunAsks;

  constructor(readonly ports: AutomationStudioLlmModelPacingPorts = {}, run?: AutomationStudioLlmModelPacing) {
    this.run = run ?? this;
    this.asks = run?.asks ?? new AutomationStudioLlmRunAsks();
  }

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
    const around = AutomationStudioLlmModelPacing.current();
    const outer = around?.ports ?? {};
    const told = (milliseconds: number): void => {
      outer.waiting?.(milliseconds);
      waiting(milliseconds);
    };
    return await AutomationStudioLlmModelPacing.within(new AutomationStudioLlmModelPacing({ ...outer, waiting: told }, around?.run), work);
  }

  /** A usable answer came: the next failure waits from the start of the schedule. */
  answered(): void {
    this.answers += 1;
    this.unusableInARow = 0;
  }
}
