import type { ClientGatewayActionCommand } from "@fluxiq/contracts/client-gateway";
import type { JsonObject } from "../../../core/index.ts";

/**
 * `server.execute_action` for one environment action: `actionType` is
 * `<environment>.<action>`, every node parameter already holds the client's
 * own ref, and `target.ref` is the first node parameter's. A client never sees
 * Core's ids.
 */
export function environmentActionCommand(actionType: string, parameters: JsonObject, ref: string | undefined, timeoutMs?: number): ClientGatewayActionCommand {
  return {
    actionType,
    parameters,
    ...(ref === undefined ? {} : { target: { ref } }),
    ...(timeoutMs === undefined ? {} : { timeoutMs })
  };
}
