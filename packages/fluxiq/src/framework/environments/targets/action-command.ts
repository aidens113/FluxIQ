import type { ClientGatewayActionCommand } from "@fluxiq/contracts/client-gateway";
import type { JsonObject } from "../../../core/index.ts";

/**
 * `server.execute_action` for one environment action: `actionType` is
 * `<environment>.<action>`, every node parameter already holds the client's
 * own ref, and `target.ref` is the first node parameter's. A client never sees
 * Core's ids. `lasting` is whether the call can make a change that lasts: it was
 * gated on a consequence. The command carries nothing else: the screen an act started on
 * is the client's newest view in `../views/view-store.ts`, which a recording opens with
 * (`../offline/start-view.ts`), not something the command holds.
 */
export function environmentActionCommand(actionType: string, parameters: JsonObject, ref: string | undefined, lasting: boolean, timeoutMs?: number): ClientGatewayActionCommand {
  return {
    actionType,
    parameters,
    lasting,
    ...(ref === undefined ? {} : { target: { ref } }),
    ...(timeoutMs === undefined ? {} : { timeoutMs })
  };
}
