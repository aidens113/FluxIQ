// One wait for a failing model, slept as the run it is in sleeps (`./pacing.ts`).
//
// It resolves as soon as its signal aborts, the caller's or the run's own, so a
// person's Stop is never held behind a timer. It resolves rather than rejects:
// what the caller reports stays the provider's own answer, not the timer's.

import { AutomationStudioLlmModelPacing } from "./pacing.ts";

/** The longest one Node timer may be: past it the timer fires at once, which would turn a long wait into none. */
const TIMER_LONGEST_MS = 2_147_483_647;

export async function automationStudioLlmModelWait(milliseconds: number, signal?: AbortSignal): Promise<void> {
  const pacing = AutomationStudioLlmModelPacing.current();
  const run = pacing?.ports;
  const signals = [signal, run?.signal].filter((each): each is AbortSignal => each !== undefined);
  const ended = signals.length > 1 ? AbortSignal.any(signals) : signals[0];
  const stopped = (): boolean => ended?.aborted === true;
  if (!(milliseconds > 0) || stopped()) return;
  pacing?.asks.waited();
  run?.waiting?.(milliseconds);
  const sleep = run?.sleep ?? slept;
  for (let left = milliseconds; left > 0 && !stopped(); left -= TIMER_LONGEST_MS) await sleep(Math.min(left, TIMER_LONGEST_MS), ended);
}

function slept(milliseconds: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise<void>((resolve) => {
    const settle = (): void => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", settle);
      resolve();
    };
    const timer = setTimeout(settle, milliseconds);
    signal?.addEventListener("abort", settle, { once: true });
  });
}
