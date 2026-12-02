// A FluxNode run's `step`, `activity` and `offline` events, from the activity Core already tells about its
// Flow (the chat's own stream, `runtime/activity/`). Only rows on the run's own project and Flow; each row is
// told in the order the hub emitted it (the subscriber is called synchronously and the run numbers each event
// as it is told). A row of kind `offline` is an `offline` event and nothing else; any other row with words is an
// `activity` event, and a step or tool row that started, succeeded or failed is also a `step`. Core's words
// only, cut to a label. Best effort: a run tells its result whether or not anything was said on the way.

import type { ClientGatewayActivity } from "@fluxiq/contracts/client-gateway";
import { automationStudioActivityHub } from "../../../../../runtime/activity/index.ts";
import type { FluxNodeRun } from "../fluxnode-run.ts";
import { fluxNodeDetailActivity, fluxNodeStatusActivity } from "./activity-event.ts";
import { fluxNodeOfflineEvent } from "./offline-event.ts";
import { FLUXNODE_MOST_LABEL, fluxNodeEventId, fluxNodeEventText } from "./sanitise.ts";

const STATES = { started: "started", succeeded: "succeeded", failed: "failed" } as const;

/** Tells `run` each step, activity row and offline pass of its Flow until the answer is called. */
export function fluxNodeStepEvents(run: FluxNodeRun): () => void {
  const { projectId, flowId } = run.target;
  let steps = 0;
  let lastStatus: string | undefined;
  return automationStudioActivityHub.subscribe((event: ClientGatewayActivity) => {
    if (event.subject.projectId !== projectId || event.subject.flowId !== flowId) return;
    const detail = event.detail;
    if (!detail) {
      const status = fluxNodeStatusActivity(event);
      if (status && status.title !== lastStatus) {
        lastStatus = status.title;
        run.tell(status);
      }
      return;
    }
    if (detail.kind === "offline") {
      const offline = fluxNodeOfflineEvent(detail);
      if (offline) {
        run.tell(offline);
        return;
      }
    }
    const activity = fluxNodeDetailActivity(event);
    if (activity) run.tell(activity);
    if ((detail.kind !== "step" && detail.kind !== "tool") || !detail.status) return;
    const label = fluxNodeEventText(detail.title, FLUXNODE_MOST_LABEL);
    if (!label) return;
    steps += 1;
    const stepId = fluxNodeEventId(detail.ref ?? event.step?.nodeId ?? `step.${event.step?.index ?? steps}`) ?? "step";
    run.tell({ type: "step", flowId, stepId, label, state: STATES[detail.status] });
  });
}
