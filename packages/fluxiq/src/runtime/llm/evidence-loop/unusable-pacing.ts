// Decisions that cannot be used, one after another, are asked for again at a pace
// (t1131): the first at once, so the model is told what was wrong and fixes it, and
// each one after that from the one schedule of waits, until a decision can be used.
//
// Loop detection still decides what a repeat means and what the round does about
// it; this only says how soon the model is asked again. A model that answers
// garbage for ever and bills nothing was otherwise asked as fast as it answered.
//
// The run in a row is the run's, not the round's (`../../models/retry/pacing.ts`):
// a fresh round does not start the waits over.

import { AutomationStudioLlmModelPacing, automationStudioLlmModelWaitMs } from "../../models/retry/index.ts";
import { automationStudioLlmModelServiceWaitSaid } from "../model-wait/index.ts";

export function automationStudioLlmEvidenceUnusablePacing(wait: (milliseconds: number, signal?: AbortSignal) => Promise<void>, signal: AbortSignal | undefined): {
  /** One more decision that could not be used: waits before it is asked for again. */
  unusable(): Promise<void>;
  /** A decision that can be used: the next unusable one is asked again at once. */
  usable(): void;
} {
  const pacing = AutomationStudioLlmModelPacing.current() ?? new AutomationStudioLlmModelPacing();
  return {
    async unusable() {
      pacing.unusableInARow += 1;
      if (pacing.unusableInARow === 1) return;
      const waitMs = automationStudioLlmModelWaitMs(pacing.unusableInARow - 2);
      await automationStudioLlmModelServiceWaitSaid({ waitMs, why: "unusable" }, async () => await wait(waitMs, signal));
    },
    usable() {
      pacing.answered();
    }
  };
}
