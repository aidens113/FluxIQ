// Follows a run's events from the start (or after a sequence number), reconnecting
// with the last id seen when the stream drops, until the `ended` event arrives.
//
// **No count of reconnects gives up (t1131).** The run goes on in the engine
// whatever the stream does, so a follower that dropped keeps reconnecting, with a
// widening wait, until the run's `ended` event arrives, the caller's signal stops
// it, or the server answers with something that is not a dropped connection (a
// refusal, an unknown run), which is thrown as it was. It used to give up after
// five reconnects with `stream_lost` while the run was still running.

import { FLUXNODE_EVENT_STREAM, type FluxNodeRunEvent } from "@fluxiq/contracts/fluxnode";
import { SdkError } from "../errors/index.ts";
import { readEventStream } from "./read-event-stream.ts";
import type { Transport } from "./transport.ts";

/** The wait before the first reconnect; each further one waits that much longer. */
const RECONNECT_STEP_MS = 150;

/** The longest wait between two reconnects: a wait, never a reason to stop. */
const RECONNECT_WAIT_CEILING_MS = 5_000;

function wait(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true }
    );
  });
}

/** Yields every event of the run at `eventsPath`, in order and once each, ending after `ended`. */
export async function* followRun(transport: Transport, eventsPath: string, options: { after?: number; signal?: AbortSignal } = {}): AsyncGenerator<FluxNodeRunEvent> {
  let last = options.after ?? 0;
  let failures = 0;
  for (;;) {
    try {
      const separator = eventsPath.includes("?") ? "&" : "?";
      const headers = { accept: FLUXNODE_EVENT_STREAM.contentType, [FLUXNODE_EVENT_STREAM.lastEventIdHeader]: String(last) };
      const response = await transport.open(`${eventsPath}${separator}${FLUXNODE_EVENT_STREAM.afterQuery}=${last}`, headers, options.signal);
      if (response.body === null) throw new SdkError("connection", "The event stream has no body.");
      for await (const event of readEventStream(response.body)) {
        if (event.seq <= last) continue;
        last = event.seq;
        failures = 0;
        yield event;
        if (event.type === "ended") return;
      }
    } catch (error) {
      const dropped = error instanceof TypeError || (error instanceof SdkError && error.code === "connection");
      if (options.signal?.aborted === true || !dropped) throw error;
    }
    failures += 1;
    await wait(Math.min(RECONNECT_WAIT_CEILING_MS, RECONNECT_STEP_MS * failures), options.signal);
    // Stopped while it waited: the caller's stop ends the follow, as the open below would.
    if (options.signal?.aborted === true) throw options.signal.reason ?? new SdkError("connection", "Following the run was stopped.");
  }
}
