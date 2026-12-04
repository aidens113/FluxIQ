// Yields a run's events and answers, before each is yielded, the ones this process answers (the check, a person-only
// moment, a transform): the one loop a run this process started (`./execute-run.ts`) and a run it follows
// (`FluxIQ.follow` with handlers) both go through. An answer the engine already took, or one to a run that has ended, is
// no error: another client may have answered first.
//
// The program's signal ends an answer wherever it is. Once it aborts, an answer the program is still working out is no
// longer waited for, the request carrying an answer to the engine is given up, and no later event is answered; the event
// is still yielded, and the follow goes on to its own end (the run's `ended` event, or the follow's signal).

import { fluxNodeAnswerEventResponseSchema, fluxNodeApiPath, type FluxNodeEventAnswer, type FluxNodeRunEvent } from "@fluxiq/contracts/fluxnode";
import { FluxNodeApiError } from "../errors/index.ts";
import type { Transport } from "./transport.ts";

const BENIGN_ANSWER_ERRORS = new Set(["event_already_answered", "run_ended"]);

export type AnsweringOptions = {
  /** This process's answer to an event, or nothing where it gives none. */
  answer(event: FluxNodeRunEvent): Promise<FluxNodeEventAnswer | undefined>;
  /** Sees every event, before it is answered. */
  onEvent?: ((event: FluxNodeRunEvent) => void) | undefined;
  /** The program's stop: aborting it ends an answer being worked out or on its way, and nothing after it is answered. */
  signal?: AbortSignal | undefined;
};

/** Resolves when `work` does or when `signal` aborts, whichever is first. What `work` does after the abort is not waited for and not thrown. */
function untilAborted(work: Promise<void>, signal: AbortSignal | undefined): Promise<void> {
  if (signal === undefined) return work;
  return new Promise((resolve, reject) => {
    const stop = (): void => resolve();
    signal.addEventListener("abort", stop, { once: true });
    work
      .then(resolve, (error: unknown) => {
        // best-effort: once the program aborts nobody waits for this answer, so its late failure has no reader
        if (signal.aborted) resolve();
        else reject(error);
      })
      .finally(() => signal.removeEventListener("abort", stop));
  });
}

async function answerEvent(transport: Transport, runId: string, event: FluxNodeRunEvent, options: AnsweringOptions): Promise<void> {
  const answer = await options.answer(event);
  if (answer === undefined || options.signal?.aborted === true) return;
  try {
    await transport.json({ method: "POST", path: fluxNodeApiPath("runAnswers", { runId }), body: answer, answer: fluxNodeAnswerEventResponseSchema, ...(options.signal === undefined ? {} : { signal: options.signal }) });
  } catch (error) {
    if (!(error instanceof FluxNodeApiError && BENIGN_ANSWER_ERRORS.has(String(error.apiCode)))) throw error;
  }
}

export async function* answeringEvents(transport: Transport, runId: string, events: AsyncIterable<FluxNodeRunEvent>, options: AnsweringOptions): AsyncGenerator<FluxNodeRunEvent> {
  for await (const event of events) {
    options.onEvent?.(event);
    if (options.signal?.aborted !== true) await untilAborted(answerEvent(transport, runId, event, options), options.signal);
    yield event;
  }
}
