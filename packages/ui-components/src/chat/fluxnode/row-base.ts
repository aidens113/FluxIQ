// What every row of a FluxNode run shares: the unit of work it belongs to, where it is shown, and when.

import type { ClientGatewayActivity } from "fluxiq/ui";

/** What the rows say of where the run is shown: the project it belongs to and the thread that started it. */
export type FluxNodeActivityContext = { projectId?: string; conversationId?: string };

/** The fields of a row that name its run: `run:<runId>` as the activity id, the event's sequence and time. */
export function rowBase(event: { runId: string; seq: number; at: number }, context: FluxNodeActivityContext, flowId?: string): Pick<ClientGatewayActivity, "activityId" | "sequence" | "subject" | "at" | "conversationId"> {
  return {
    activityId: `run:${event.runId}`,
    sequence: event.seq,
    subject: { kind: "run", id: event.runId, projectId: context.projectId ?? "", ...(flowId === undefined ? {} : { flowId }) },
    at: new Date(event.at).toISOString(),
    ...(context.conversationId === undefined ? {} : { conversationId: context.conversationId })
  };
}
