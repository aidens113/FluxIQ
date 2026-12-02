// An activity row of kind `offline` (the offline engine started or ended a pass) as a run's `offline` event.
// A row that does not say its phase and scope is not told as one: the caller keeps it as a plain note.

import type { ClientGatewayActivity } from "@fluxiq/contracts/client-gateway";
import type { FluxNodeRunEventBody } from "../fluxnode-run.ts";
import { FLUXNODE_MOST_LABEL, FLUXNODE_MOST_PERSON_TEXT, fluxNodeEventText } from "./sanitise.ts";

type Offline = Extract<FluxNodeRunEventBody, { type: "offline" }>;

export function fluxNodeOfflineEvent(detail: NonNullable<ClientGatewayActivity["detail"]>): Offline | undefined {
  const offline = detail.offline;
  if (!offline?.phase || !offline.scope) return undefined;
  const note = fluxNodeEventText(offline.note, FLUXNODE_MOST_PERSON_TEXT);
  const verdict = fluxNodeEventText(offline.outcome?.verdict, FLUXNODE_MOST_LABEL);
  const outcome = offline.phase === "ended" && offline.outcome && verdict ? { passed: offline.outcome.passed, failed: offline.outcome.failed, notCovered: offline.outcome.notCovered, verdict } : undefined;
  return { type: "offline", phase: offline.phase, scope: offline.scope, ...(outcome ? { outcome } : {}), ...(note ? { note } : {}) };
}
