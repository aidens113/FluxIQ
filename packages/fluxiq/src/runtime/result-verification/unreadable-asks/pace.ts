// How soon a check is asked again: after a reply that could not be read, or a call the model service did not answer.
//
// **At a pace (t979, t1131).** Nothing but the purse, the attempt's budget, a Stop and the check's own deadline ends a
// check that keeps failing, so asking again as fast as it fails is a tight loop: a scripted judge whose reply missed one
// field was asked 2,399 times in 90 s (t994 W1). The first ask after an unreadable reply goes out at once, since naming
// what to change is the fix; every other one waits by the one schedule of waits for a failing model
// (`../../models/retry/schedule.ts`), which grows with each in a row and starts over once a reply is read.
//
// **A long wait is not one of these.** A provider that says to come back later than the schedule's longest wait is never
// slept on (`../../models/retry/decision.ts`): the call fails as that, the check ends with it, and the run waits for the
// person, so the deadline is never extended by it.
//
// **A wait is not the check's time.** Its deadline bounds the asking, so every wait made inside the check -- these, and a
// call's own retries -- is left out of it (`heldMs`), as a wait for a person is. A wait ends at once on the check's signal.
//
// **An ask at once still gives timers their turn.** What ends a check whose replies stay unreadable is its deadline, and a
// deadline is a timer. A provider that answers in promise jobs alone -- a cached, in-process or scripted one -- would
// never let it run.

import { AutomationStudioLlmModelPacing, automationStudioLlmModelWait, automationStudioLlmModelWaitMs } from "../../models/retry/index.ts";
import { automationStudioLlmModelServiceWaitSaid } from "../../llm/model-wait/index.ts";

export type AutomationStudioResultAskPace = {
  /** One more reply that could not be read: resolves when the check may be asked again. */
  unreadable(signal: AbortSignal): Promise<void>;
  /** One more call the model service did not answer: resolves when the check may be asked again. */
  unanswered(signal: AbortSignal): Promise<void>;
  /** A reply was read: the next failure waits from the start. */
  read(): void;
  /** Runs one of the check's calls, its own retries' waits counted in `heldMs`. */
  asking<T>(call: () => Promise<T>): Promise<T>;
  /** How long the check has waited for the model service so far. */
  heldMs(): number;
};

export function automationStudioResultAskPace(): AutomationStudioResultAskPace {
  let unread = 0;
  let silent = 0;
  let held = 0;
  const observed = async <T>(work: () => Promise<T>): Promise<T> => await AutomationStudioLlmModelPacing.observing((milliseconds) => { held += milliseconds; }, work);
  const wait = async (earlier: number, why: "no_answer" | "unusable", signal: AbortSignal): Promise<void> => {
    const waitMs = automationStudioLlmModelWaitMs(earlier);
    await observed(async () => await automationStudioLlmModelServiceWaitSaid({ waitMs, why }, async () => await automationStudioLlmModelWait(waitMs, signal)));
  };
  return {
    async unreadable(signal) {
      silent = 0;
      unread += 1;
      if (unread === 1) await new Promise<void>((resolve) => { setImmediate(resolve); });
      else await wait(unread - 2, "unusable", signal);
    },
    async unanswered(signal) {
      silent += 1;
      await wait(silent - 1, "no_answer", signal);
    },
    read() {
      unread = 0;
      silent = 0;
    },
    asking: observed,
    heldMs: () => held
  };
}
