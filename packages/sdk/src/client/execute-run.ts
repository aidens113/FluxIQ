// One run from request to its last event: start it, follow its events, answer the
// ones that wait for this process, and stop it when the program's signal aborts.

import {
  FLUXNODE_API_PATHS,
  fluxNodeApiPath,
  fluxNodeStartRunResponseSchema,
  fluxNodeStopRunResponseSchema,
  type FluxNodeRunEvent,
  type FluxNodeRunRequestInput
} from "@fluxiq/contracts/fluxnode";
import type { FluxIQClientSettings } from "@fluxiq/contracts/connection";
import type { AnyFluxNode } from "../define/index.ts";
import { SdkError } from "../errors/index.ts";
import { answerFor } from "./answer-event.ts";
import { answeringEvents } from "./answering-events.ts";
import { followRun } from "./follow-run.ts";
import { startRunBody } from "./start-run-body.ts";
import type { RunOptions } from "./run-types.ts";
import type { Transport } from "./transport.ts";

/**
 * How long, after the program aborts, its stop request is given to bring the run's `ended` event before the follow ends
 * (t1131 finding 6). Class timing: a stop that the server acknowledges ends the run and its event arrives well within it;
 * a server that is gone cannot hold the program past it.
 */
const STOP_GRACE_MS = 750;

/** Read through a call: the signal may have aborted since the check at the top narrowed it. */
function abortedNow(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

/**
 * Starts the run `request` describes and yields its events until `ended`. `node` supplies the check; `settings`
 * are the connection's client settings, sent as `context.clientSettings`.
 */
export async function* executeRun(transport: Transport, request: FluxNodeRunRequestInput, node: AnyFluxNode | undefined, options: RunOptions, settings: FluxIQClientSettings | undefined): AsyncGenerator<FluxNodeRunEvent> {
  if (options.signal?.aborted === true) throw new SdkError("aborted", "The AbortSignal was already aborted, so the run was not started.");
  const body = startRunBody(request, settings);
  const state = await transport.json({ method: "POST", path: FLUXNODE_API_PATHS.runs, body, answer: fluxNodeStartRunResponseSchema });
  // The follow has its own signal: the program's abort sends the stop, gives it the grace, then ends the follow. An
  // answer is ended by the program's abort itself, so the grace is spent reading the run's end, not waiting on an answer.
  const following = new AbortController();
  let graceTimer: ReturnType<typeof setTimeout> | undefined;
  const stopWhenAborted = (): void => {
    graceTimer = setTimeout(() => following.abort(new SdkError("aborted", "The run was told to stop, but its end could not be read in time.", { hint: "Read the run with `getRun`: it ends `stopped` once the server has seen the stop." })), STOP_GRACE_MS);
    transport
      .json({ method: "POST", path: fluxNodeApiPath("runStop", { runId: state.runId }), body: {}, answer: fluxNodeStopRunResponseSchema })
      .catch(() => {
        /* best-effort: the run may have ended already, and its ended event says how */
      });
  };
  options.signal?.addEventListener("abort", stopWhenAborted, { once: true });
  // Aborted while the run was starting: the stop goes at once.
  if (abortedNow(options.signal)) stopWhenAborted();
  try {
    yield* answeringEvents(transport, state.runId, followRun(transport, state.eventsPath, { signal: following.signal, onUnreachable: options.onUnreachable }), { answer: (event) => answerFor(event, node, options), onEvent: options.onEvent, signal: options.signal });
  } finally {
    options.signal?.removeEventListener("abort", stopWhenAborted);
    clearTimeout(graceTimer);
  }
}
