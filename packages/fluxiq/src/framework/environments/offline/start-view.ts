import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { ClientGatewayTraceEvent, ClientGatewayTraceStore } from "../../../client-gateway/index.ts";
import type { EnvironmentNames } from "../names/index.ts";
import { isEnvironmentView } from "../views/index.ts";

/**
 * The view a recording began in: the newest view of this environment the recording holds before
 * its first act of it. A trace claims a session at its first outbound message, so the view the
 * client sent before that is in no recorded message; the claim record carries the view Core
 * already held for the session (`session.claimed`, `held`: the environment's view store, through
 * `traceHolders`, `../register/register-environment.ts`), with no message to the client. A view
 * the client sent after the claim, before the first
 * act, is newer and stands in its place. `undefined` when the recording holds no act of this
 * environment, or no view before its first: a recording made before the claim carried it, or by a
 * client that never sent a view. The screen is never guessed.
 */
export async function environmentRecordingStartView(source: { store: ClientGatewayTraceStore; traceId: string }, names: EnvironmentNames): Promise<EnvironmentView | undefined> {
  const events = await source.store.readEventRange(source.traceId, 1, Number.MAX_SAFE_INTEGER);
  let latest: EnvironmentView | undefined;
  for (const event of events) {
    if (event.kind === "lifecycle" && event.messageType === "session.claimed") {
      const held = field(messageOf(event), "held");
      for (const each of Array.isArray(held) ? held : []) {
        const view = viewIn(each, names);
        if (view !== undefined) latest = view;
      }
      continue;
    }
    if (event.kind === "inbound" && event.messageType === "client.state_update") {
      const view = viewIn(field(messageOf(event), "payload"), names);
      if (view !== undefined) latest = view;
      continue;
    }
    if (event.kind !== "outbound" || event.messageType !== "server.execute_action" || event.payload.encoding !== "json") continue;
    const actionType = field(field(event.payload.value, "payload"), "actionType");
    if (typeof actionType === "string" && names.actionOf(actionType) !== undefined) return latest;
  }
  return undefined;
}

/** The view a state update (a `client.state_update`'s payload) carries for this environment, when it is one. */
function viewIn(payload: unknown, names: EnvironmentNames): EnvironmentView | undefined {
  const metadata = field(payload, "metadata");
  if (field(metadata, "domainId") !== names.domainId || field(metadata, "inputId") !== names.viewInput) return undefined;
  const view = field(field(payload, "state"), "view");
  return isEnvironmentView(view) ? view : undefined;
}

/** The recorded message: an inbound one is recorded as the JSON text it arrived as, which the gateway only records once it parsed; a claim, as JSON. */
function messageOf(event: ClientGatewayTraceEvent): unknown {
  if (event.payload.encoding === "json") return event.payload.value;
  return event.payload.encoding === "text" ? JSON.parse(event.payload.text) : undefined;
}

function field(value: unknown, name: string): unknown {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>)[name] : undefined;
}
