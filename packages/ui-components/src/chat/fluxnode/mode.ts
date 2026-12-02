// Whether a followed run is working live (the page, the model) or offline (the engine running the Flow against its
// saved recordings, which acts on nothing and calls no model). No styling here: a client decides how it looks.

import type { FluxNodeRunEventView } from "../ports/index.ts";

/** `offline` from an offline pass's start until its end or the run's; `live` otherwise. */
export function fluxNodeMode(events: readonly FluxNodeRunEventView[]): "live" | "offline" {
  for (let at = events.length - 1; at >= 0; at -= 1) {
    const event = events[at]!;
    if (event.type === "ended") return "live";
    if (event.type === "offline") return event.phase === "started" ? "offline" : "live";
  }
  return "live";
}
