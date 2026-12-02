import type { ClientGatewayActionCommand } from "@fluxiq/contracts/client-gateway";
import type { JsonObject } from "../../../core/index.ts";

/**
 * `server.execute_action` for one environment action: `actionType` is
 * `<environment>.<action>`, every node parameter already holds the client's
 * own ref, and `target.ref` is the first node parameter's. A client never sees
 * Core's ids. The command carries nothing else: the screen an act started on
 * is in the run's recording because Core asked the client for it just before
 * (`../views/view-store.ts`, `refresh`), not because the command holds it.
 */
export function environmentActionCommand(actionType: string, parameters: JsonObject, ref: string | undefined, timeoutMs?: number): ClientGatewayActionCommand {
  return {
    actionType,
    parameters,
    ...(ref === undefined ? {} : { target: { ref } }),
    ...(timeoutMs === undefined ? {} : { timeoutMs })
  };
}
