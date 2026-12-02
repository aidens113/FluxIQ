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
 * Starts the run `request` describes and yields its events until `ended`. `node` supplies the check; `settings`
 * are the connection's client settings, sent as `context.clientSettings`.
 */
export async function* executeRun(transport: Transport, request: FluxNodeRunRequestInput, node: AnyFluxNode | undefined, options: RunOptions, settings: FluxIQClientSettings | undefined): AsyncGenerator<FluxNodeRunEvent> {
  if (options.signal?.aborted === true) throw new SdkError("aborted", "The AbortSignal was already aborted, so the run was not started.");
  const body = startRunBody(request, settings);
  const state = await transport.json({ method: "POST", path: FLUXNODE_API_PATHS.runs, body, answer: fluxNodeStartRunResponseSchema });
  const stopWhenAborted = (): void => {
    transport
      .json({ method: "POST", path: fluxNodeApiPath("runStop", { runId: state.runId }), body: {}, answer: fluxNodeStopRunResponseSchema })
      .catch(() => {
        /* best-effort: the run may have ended already, and its ended event says how */
      });
  };
  options.signal?.addEventListener("abort", stopWhenAborted, { once: true });
  try {
    yield* answeringEvents(transport, state.runId, followRun(transport, state.eventsPath), { answer: (event) => answerFor(event, node, options), onEvent: options.onEvent });
  } finally {
    options.signal?.removeEventListener("abort", stopWhenAborted);
  }
}
