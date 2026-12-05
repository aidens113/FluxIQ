// A run's events as the program reads them (GET runs/{runId}/events): every event after `afterSeq`,
// the ones already told first, then each as it is told, ending after `ended`. The reader going away
// (`signal`) ends the reading and never the run.
//
// **Only what is on the run's record** (`FluxNodeRun.keptEventsAfter`): an event is read once the record holding it is
// written, so a Core killed under the run reads back everything a program was told, and numbers the ending it tells then
// after it. A program that read further than a restored run's record would skip that ending and never hear it.

import type { FluxNodeRunEvent } from "@fluxiq/contracts/fluxnode";
import type { FluxNodeRun } from "../fluxnode-run.ts";

export async function* fluxNodeEventStream(run: FluxNodeRun, afterSeq: number, signal: AbortSignal): AsyncGenerator<FluxNodeRunEvent> {
  let seen = Math.max(0, Math.floor(afterSeq));
  while (!signal.aborted) {
    const fresh = run.keptEventsAfter(seen);
    for (const event of fresh) {
      seen = event.seq;
      yield event;
      if (event.type === "ended") return;
    }
    if (run.result && run.eventsAfter(seen).length === 0) return;
    await nextEventOrAbort(run, seen, signal);
  }
}

/** Resolves once an event after `seen` is on the record, or the reader went away. */
async function nextEventOrAbort(run: FluxNodeRun, seen: number, signal: AbortSignal): Promise<void> {
  await new Promise<void>((resolve) => {
    const done = (): void => {
      stopListening();
      signal.removeEventListener("abort", done);
      resolve();
    };
    const stopListening = run.listenKept(done);
    signal.addEventListener("abort", done, { once: true });
    if (run.keptEventsAfter(seen).length > 0 || signal.aborted) done();
  });
}
