// Follows a run's events from the start (or after a sequence number), reconnecting
// with the last id seen when the stream drops, until the `ended` event arrives.
//
// **No count of reconnects gives up (t1131).** The run goes on in the engine
// whatever the stream does, so a follower that dropped keeps reconnecting, with a
// widening wait, until the run's `ended` event arrives, the caller's signal stops
// it, or the server answers with something that is not a dropped connection (a
// refusal, an unknown run), which is thrown as it was. It used to give up after
// five reconnects while the run was still running.
//
// **A server that stays unreachable is told, each wait (t1131 finding 6).** The
// caller's `onUnreachable` hears how long it has been unreachable and when the next
// try is, so a program can decide to stop; aborting the signal ends the follow.

import { FLUXNODE_EVENT_STREAM, type FluxNodeRunEvent } from "@fluxiq/contracts/fluxnode";
import { SdkError } from "../errors/index.ts";
import { readEventStream } from "./read-event-stream.ts";
import type { UnreachableNotice } from "./unreachable-notice.ts";
import type { Transport } from "./transport.ts";

/** The wait before the first reconnect; each further one waits that much longer. */
const RECONNECT_STEP_MS = 150;

/** The longest wait between two reconnects: a wait, never a reason to stop. */
const RECONNECT_WAIT_CEILING_MS = 5_000;

function wait(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve) => {
    const stop = (): void => {
      clearTimeout(timer);
      resolve();
    };
    // The listener goes when the timer fires, so a long follow leaves none behind per reconnect.
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", stop);
      resolve();
    }, ms);
    signal?.addEventListener("abort", stop, { once: true });
  });
}

/** Yields every event of the run at `eventsPath`, in order and once each, ending after `ended`. */
export async function* followRun(transport: Transport, eventsPath: string, options: { after?: number; signal?: AbortSignal; onUnreachable?: ((notice: UnreachableNotice) => void) | undefined } = {}): AsyncGenerator<FluxNodeRunEvent> {
  let last = options.after ?? 0;
  let failures = 0;
  let unreachableSince = 0;
  for (;;) {
    let reason = "";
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
      reason = error instanceof Error ? error.message : "unreachable";
    }
    if (failures === 0) unreachableSince = Date.now();
    failures += 1;
    const nextTryMs = Math.min(RECONNECT_WAIT_CEILING_MS, RECONNECT_STEP_MS * failures);
    options.onUnreachable?.({ unreachableMs: Date.now() - unreachableSince, nextTryMs, failures, reason: reason === "" ? "The event stream closed." : reason });
    await wait(nextTryMs, options.signal);
    // Stopped while it waited: the caller's stop ends the follow, as the open below would.
    if (options.signal?.aborted === true) throw options.signal.reason ?? new SdkError("connection", "Following the run was stopped.");
  }
}
