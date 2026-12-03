// One wait for a silent model service: the delay for the Nth silence in a row, from the one
// schedule every wait for a failing model is taken from (`../../models/retry/schedule.ts`),
// and the one plain sentence the chat says about it. Waiting costs nothing and never runs
// out; only the delay between asks grows, so a long outage is polled gently.

import { automationStudioLlmModelWaitMs, automationStudioLlmModelWaitWords } from "../../models/retry/index.ts";

/** `backoffs` is how many silences came before this one, in a row; it resets to 0 when the provider answers. */
export function automationStudioAnswerFirstBackoff(backoffs: number): { waitMs: number; say: string } {
  const waitMs = automationStudioLlmModelWaitMs(backoffs);
  return { waitMs, say: automationStudioLlmModelWaitWords(waitMs) };
}
