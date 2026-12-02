import type { FluxNodeCaller } from "../../../framework/automation-service/service/fluxnode/index.ts";
import type { FluxNodeCredentialKind } from "./credential-of.ts";

/** A signed-in person as the FluxNode service sees them: never the open-mode owner. */
export type FluxNodePersonCaller = Extract<FluxNodeCaller, { principal: "person" }>;

const VIA: Readonly<Record<FluxNodeCredentialKind, FluxNodePersonCaller["via"]>> = Object.freeze({ "panel-session": "panel_session", "paired-client": "paired_client", "api-key": "api_key" });

/**
 * The service's caller for a person the server authenticated: their user id and the
 * authenticated session their model calls are paid through (`actorSessionId`; a paired
 * client's is its gateway actor session, `client-gateway:<id>`). Both come from the
 * server's own authentication, never from the request body.
 *
 * Each credential is carried as the channel it came through: a panel session as `panel_session`, a
 * paired client as `paired_client`, an API key as `api_key`. A key acts with the person's own role,
 * as their sign-in does; the channel only says how the call was proven.
 */
export function fluxNodePersonCaller(kind: FluxNodeCredentialKind, actorUserId: string, actorSessionId: string): FluxNodePersonCaller {
  if (!actorUserId || !actorSessionId) throw new TypeError("A FluxNode person caller needs the authenticated user and session.");
  return Object.freeze({ principal: "person", policy: "FluxNodeRunner", via: VIA[kind], actorUserId, actorSessionId });
}
