// Who a FluxNode run the chat starts is for (I-10): the person whose turn asked, under the session the request
// itself was authenticated with (`../commands/caller.ts`, which also says whether a paired client asked), never
// one a request body named. A paired client's session is the client's own; that person sees and controls only the
// runs they started, and their key pays.

import type { FluxNodeCaller } from "../../../framework/automation-service/service/fluxnode/index.ts";

export function automationStudioConversationFluxNodeCaller(actor: { userId: string; sessionId: string }, paired: boolean): FluxNodeCaller {
  return { principal: "person", policy: "FluxNodeRunner", via: paired ? "paired_client" : "panel_session", actorUserId: actor.userId, actorSessionId: actor.sessionId };
}
