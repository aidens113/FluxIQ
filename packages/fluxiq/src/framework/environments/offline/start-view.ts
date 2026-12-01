import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { ClientGatewayTraceStore } from "../../../client-gateway/index.ts";
import type { EnvironmentNames } from "../names/index.ts";
import { ENVIRONMENT_COMMAND_VIEW_KEY } from "../targets/index.ts";
import { isEnvironmentView } from "../views/index.ts";

/**
 * The view a recording began in: the one its first act of this environment was found in, which
 * that act's command carries (`../targets/action-command.ts`). No answer holds it, since the
 * client sent it before the recording began. `undefined` when the recording holds no act of this
 * environment, or its first holds no view (it was recorded before commands carried one).
 */
export async function environmentRecordingStartView(source: { store: ClientGatewayTraceStore; traceId: string }, names: EnvironmentNames): Promise<EnvironmentView | undefined> {
  const events = await source.store.readEventRange(source.traceId, 1, Number.MAX_SAFE_INTEGER);
  for (const event of events) {
    if (event.kind !== "outbound" || event.messageType !== "server.execute_action" || event.payload.encoding !== "json") continue;
    const payload = field(event.payload.value, "payload");
    const actionType = field(payload, "actionType");
    if (typeof actionType !== "string" || names.actionOf(actionType) === undefined) continue;
    const view = field(field(payload, "metadata"), ENVIRONMENT_COMMAND_VIEW_KEY);
    return isEnvironmentView(view) ? view : undefined;
  }
  return undefined;
}

function field(value: unknown, name: string): unknown {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>)[name] : undefined;
}
