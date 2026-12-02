// Yields a run's events and answers, before each is yielded, the ones this process answers (the check, a person-only
// moment, a transform): the one loop a run this process started (`./execute-run.ts`) and a run it follows
// (`FluxIQ.follow` with handlers) both go through. An answer the engine already took, or one to a run that has ended, is
// no error: another client may have answered first.

import { fluxNodeAnswerEventResponseSchema, fluxNodeApiPath, type FluxNodeEventAnswer, type FluxNodeRunEvent } from "@fluxiq/contracts/fluxnode";
import { FluxNodeApiError } from "../errors/index.ts";
import type { Transport } from "./transport.ts";

const BENIGN_ANSWER_ERRORS = new Set(["event_already_answered", "run_ended"]);

export type AnsweringOptions = {
  /** This process's answer to an event, or nothing where it gives none. */
  answer(event: FluxNodeRunEvent): Promise<FluxNodeEventAnswer | undefined>;
  /** Sees every event, before it is answered. */
  onEvent?: ((event: FluxNodeRunEvent) => void) | undefined;
};

export async function* answeringEvents(transport: Transport, runId: string, events: AsyncIterable<FluxNodeRunEvent>, options: AnsweringOptions): AsyncGenerator<FluxNodeRunEvent> {
  for await (const event of events) {
    options.onEvent?.(event);
    const answer = await options.answer(event);
    if (answer !== undefined) {
      try {
        await transport.json({ method: "POST", path: fluxNodeApiPath("runAnswers", { runId }), body: answer, answer: fluxNodeAnswerEventResponseSchema });
      } catch (error) {
        if (!(error instanceof FluxNodeApiError && BENIGN_ANSWER_ERRORS.has(String(error.apiCode)))) throw error;
      }
    }
    yield event;
  }
}
