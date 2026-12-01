// Whether a run is working live or checking itself offline, as plain words a person reads. Driven by the run's
// `activity` and `offline` events: an offline pass started is "Offline", its end is live again.

import type { PanelRunEvent } from "./run-types";

export type RunLiveState = { mode: "live" | "offline"; label: string; detail?: string };

export const RUN_STARTING_STATE: RunLiveState = Object.freeze({ mode: "live", label: "Live" });

export function runLiveStateAfter(current: RunLiveState, event: PanelRunEvent): RunLiveState {
  if (event.type === "offline") {
    return event.phase === "started"
      ? { mode: "offline", label: "Offline", detail: event.note ?? "Checking the saved steps against earlier recordings." }
      : { mode: "live", label: "Live", ...(event.note ? { detail: event.note } : {}) };
  }
  if (event.type === "activity" && current.mode === "live") return { mode: "live", label: "Live", detail: event.detail ?? event.title };
  return current;
}
