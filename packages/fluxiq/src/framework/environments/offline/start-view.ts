import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { ClientGatewayTraceStateShown, type ClientGatewayTraceStore } from "../../../client-gateway/index.ts";
import type { EnvironmentNames } from "../names/index.ts";
import { EnvironmentSight, environmentSightReader, type EnvironmentWithTrace } from "./trace-state/index.ts";

/**
 * The view a recording began in: the newest view of this environment the recording holds before
 * its first act of it, on that act's session. A trace claims a session at its first outbound
 * message, so the view the client sent before that is in no recorded message; the claim record
 * carries the view Core already held for the session (`session.claimed`, `held`: the environment's
 * view store, through `traceHolders`, `../register/register-environment.ts`). A view the client
 * sent after the claim, before the first act, is newer and stands in its place; one the live store
 * refused is not read (`./trace-state/sight-reader.ts`). `undefined` when the recording holds no
 * act of this environment, or no view before its first. The view is never guessed.
 */
export async function environmentRecordingStartView(source: { store: ClientGatewayTraceStore; traceId: string }, environment: EnvironmentWithTrace, names: EnvironmentNames): Promise<EnvironmentView | undefined> {
  const events = await source.store.readEventRange(source.traceId, 1, Number.MAX_SAFE_INTEGER);
  const shown = new ClientGatewayTraceStateShown(events, { sightOf: environmentSightReader(environment, names) });
  const latest = new Map<string | undefined, EnvironmentView | undefined>();
  for (const event of events) {
    const said = shown.at(event.sequence);
    if (said !== undefined) latest.set(event.session, EnvironmentSight.of(said)?.view);
    if (event.kind !== "outbound" || event.messageType !== "server.execute_action" || event.payload.encoding !== "json") continue;
    const actionType = field(field(event.payload.value, "payload"), "actionType");
    if (typeof actionType === "string" && names.actionOf(actionType) !== undefined) return latest.get(event.session);
  }
  return undefined;
}

function field(value: unknown, name: string): unknown {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>)[name] : undefined;
}
