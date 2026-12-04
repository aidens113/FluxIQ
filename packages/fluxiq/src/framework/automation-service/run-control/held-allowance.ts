// How long the host a run works on keeps its place for a run a person holds, and what becomes of the place then
// (t1131 H-3). The allowance is the host's, never the run's: the run is not ended by it. Once a hold has lasted it, the
// host takes its place back (`over`) and the run parks, with everything it kept, to be carried on later. A host that
// gives none (a local one, whose browser is the person's own and whom nobody else waits for) keeps holding.
//
// Set around the work a host runs (`within`), and read by whatever opens a run on the run control (`./registry.ts`), so
// every run the work opens, a part's included, is held by the same rule.

import { AsyncLocalStorage } from "node:async_hooks";

/** The longest one timer may be: past it a timer fires at once, which would turn a long allowance into none. */
const TIMER_LONGEST_MS = 2_147_483_647;

export class AutomationStudioHeldRunAllowance {
  private static readonly frames = new AsyncLocalStorage<AutomationStudioHeldRunAllowance>();

  /** `over` is told once the hold has lasted `ms`: the host's place is to be given back. */
  constructor(readonly ms: number, readonly over: () => void) {
    if (!Number.isSafeInteger(ms) || ms < 1 || ms > TIMER_LONGEST_MS) throw new RangeError(`held_run.allowance_invalid: a host's allowance for a held run is a whole number of milliseconds from 1 to ${TIMER_LONGEST_MS}.`);
  }

  /** The allowance of the host this work runs on, where it gives one. */
  static current(): AutomationStudioHeldRunAllowance | undefined {
    return AutomationStudioHeldRunAllowance.frames.getStore();
  }

  /** Runs `work` on a host that gives `allowance`; with none, as it stands. */
  static async within<T>(allowance: AutomationStudioHeldRunAllowance | undefined, work: () => Promise<T>): Promise<T> {
    return allowance === undefined ? await work() : await AutomationStudioHeldRunAllowance.frames.run(allowance, work);
  }
}
