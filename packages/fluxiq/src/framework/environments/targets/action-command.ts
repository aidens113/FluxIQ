import type { ClientGatewayActionCommand } from "@fluxiq/contracts/client-gateway";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../core/index.ts";
import { ENVIRONMENT_COMMAND_VIEW_KEY } from "./command-view-key.ts";

/**
 * `server.execute_action` for one environment action: `actionType` is
 * `<environment>.<action>`, every node parameter already holds the client's
 * own ref, and `target.ref` is the first node parameter's. A client never sees
 * Core's ids.
 *
 * `foundIn` is the view the targets were found in, its secret values already
 * dropped. It rides in `metadata` under `ENVIRONMENT_COMMAND_VIEW_KEY`, so a
 * recording of the run holds the view each act was found in, the one before an
 * attempt's first act included, which no answer carries: the offline engine
 * finds the Flow's targets in it again, by the same identity rules, when it runs
 * the Flow on that recording (`../offline/`). A client ignores it.
 */
export function environmentActionCommand(actionType: string, parameters: JsonObject, ref: string | undefined, timeoutMs?: number, foundIn?: EnvironmentView): ClientGatewayActionCommand {
  return {
    actionType,
    parameters,
    ...(ref === undefined ? {} : { target: { ref } }),
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
    ...(foundIn === undefined ? {} : { metadata: { [ENVIRONMENT_COMMAND_VIEW_KEY]: foundIn as unknown as JsonObject } })
  };
}
