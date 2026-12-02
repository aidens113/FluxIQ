// The status line a run's rows give, as the client relay's paced display does for work a gateway
// reports: what the work header says above the composer. No DOM.

import type { ActivityDisplay, ClientGatewayActivity } from "fluxiq/ui";

/** The display for a run whose newest row is `last`; null before it has said anything. */
export function fluxNodeDisplay(last: ClientGatewayActivity | undefined): ActivityDisplay | null {
  if (last === undefined) return null;
  const ended = last.phase === "done" || last.phase === "failed";
  const waiting = last.phase === "waiting_permission" || last.phase === "paused";
  return {
    activityId: last.activityId,
    subjectKind: "run",
    phase: last.phase,
    headline: last.label,
    detail: null,
    step: null,
    working: !ended && !waiting,
    outcome: ended ? (last.phase === "done" ? "done" : "failed") : waiting ? "waiting" : null,
    sequence: last.sequence,
    kind: "action",
    status: null
  };
}
