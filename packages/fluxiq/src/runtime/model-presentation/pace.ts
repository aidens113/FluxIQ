import { setImmediate as nextTurn } from "node:timers/promises";

/** Called once per unit of work; returns a promise only when it is time to yield the event loop. */
export type ModelPresentationTick = () => Promise<void> | undefined;

const STRIDE = 1024;

/** Thrown by a tick once the request's signal has aborted; only the presenter catches it. */
export const MODEL_PRESENTATION_CANCELLED: object = Object.freeze({ cancelled: true });

/**
 * Cooperative pacing for long canonical passes: every STRIDE units it yields a
 * turn so an abort can land, and after an abort every tick throws the sentinel.
 * STRIDE only spaces the yields; it never limits how much data is read.
 */
export function createModelPresentationPace(signal: AbortSignal | undefined): ModelPresentationTick {
  let units = 0;
  const check = () => {
    if (signal?.aborted) throw MODEL_PRESENTATION_CANCELLED;
  };
  return () => {
    check();
    units += 1;
    if (units % STRIDE !== 0) return undefined;
    return nextTurn().then(check);
  };
}
