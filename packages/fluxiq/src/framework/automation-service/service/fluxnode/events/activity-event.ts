// An activity row as a run's `activity` event: the progress words a person reads in the chat (kind, title,
// status, ref, the row's text, the Flow). Core's words only, cut like the step events; nothing else of the row.

import type { ClientGatewayActivity } from "@fluxiq/contracts/client-gateway";
import type { FluxNodeActivityKind } from "@fluxiq/contracts/fluxnode";
import type { FluxNodeRunEventBody } from "../fluxnode-run.ts";
import { FLUXNODE_MOST_LABEL, FLUXNODE_MOST_PERSON_TEXT, fluxNodeEventId, fluxNodeEventText } from "./sanitise.ts";

type Activity = Extract<FluxNodeRunEventBody, { type: "activity" }>;

/** The kind a row reports as: a step that recovered is a recovery, a note that carries a project card is a project change. */
export function fluxNodeActivityKind(detail: NonNullable<ClientGatewayActivity["detail"]>): FluxNodeActivityKind {
  if (detail.kind === "step" && detail.recovery) return "recovery";
  if (detail.kind === "note" && detail.project) return "project";
  return detail.kind === "offline" ? "note" : detail.kind;
}

/** The event for a row with a detail, or `undefined` when it has no words. */
export function fluxNodeDetailActivity(event: ClientGatewayActivity): Activity | undefined {
  const detail = event.detail;
  const title = fluxNodeEventText(detail?.title, FLUXNODE_MOST_LABEL);
  if (!detail || !title) return undefined;
  const text = fluxNodeEventText(detail.text, FLUXNODE_MOST_PERSON_TEXT);
  const ref = fluxNodeEventId(detail.ref);
  const flowId = fluxNodeEventId(event.subject.flowId);
  return { type: "activity", kind: fluxNodeActivityKind(detail), title, ...(detail.status ? { status: detail.status } : {}), ...(ref ? { ref } : {}), ...(text ? { detail: text } : {}), ...(flowId ? { flowId } : {}) };
}

/** The event for a status-only row: the one-line sentence, told only when it changes. */
export function fluxNodeStatusActivity(event: ClientGatewayActivity): Activity | undefined {
  const title = fluxNodeEventText(event.label, FLUXNODE_MOST_LABEL);
  const flowId = fluxNodeEventId(event.subject.flowId);
  return title ? { type: "activity", kind: "status", title, ...(flowId ? { flowId } : {}) } : undefined;
}
