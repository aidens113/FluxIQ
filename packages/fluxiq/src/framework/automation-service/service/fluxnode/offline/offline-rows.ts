// What the offline engine said during a run (t1114 I-7): its `offline` activity rows on the run's own project
// and Flow (`../../answer-first/offline-engine/activity.ts`), kept as they arrive. The last pass after the
// draft is the run's offline outcome; a row that says why it did not run is its note.

import type { ClientGatewayActivity, ClientGatewayActivityOffline } from "@fluxiq/contracts/client-gateway";
import { automationStudioActivityHub } from "../../../../../runtime/activity/index.ts";

export type FluxNodeOfflineRows = {
  /** The last ended pass's outcome, preferring one after the draft over one from the model's tool. */
  outcome: ClientGatewayActivityOffline["outcome"] | undefined;
  /** The last sentence saying why the engine did not run, or could not. */
  note: string | undefined;
  /** The answer stops listening. */
  stop: () => void;
};

export function fluxNodeOfflineRows(on: { projectId: string; flowId: string }): FluxNodeOfflineRows {
  let afterDraft: ClientGatewayActivityOffline["outcome"] | undefined;
  let byTool: ClientGatewayActivityOffline["outcome"] | undefined;
  const rows: FluxNodeOfflineRows = {
    get outcome() { return afterDraft ?? byTool; },
    note: undefined,
    stop: () => undefined
  };
  rows.stop = automationStudioActivityHub.subscribe((event: ClientGatewayActivity) => {
    const offline = event.detail?.kind === "offline" ? event.detail.offline : undefined;
    if (!offline || offline.phase !== "ended" || event.subject.projectId !== on.projectId || event.subject.flowId !== on.flowId) return;
    if (offline.outcome) {
      if (offline.scope === "tool") byTool = offline.outcome;
      else afterDraft = offline.outcome;
    }
    if (offline.note) rows.note = offline.note;
  });
  return rows;
}
