import type { JsonObject } from "../../../core/index.ts";
import type { EnvironmentClientCommand } from "../client/index.ts";

/**
 * `server.execute_action` for one environment action: `actionType` is
 * `<environment>.<action>`, every node parameter already holds the client's
 * own ref, and `target.ref` is the first node parameter's. A client never sees
 * Core's ids. `lasting` is whether the call can make a change that lasts: it was
 * gated on a consequence. The command carries nothing else: the screen an act started on
 * is in the run's recording because Core asked the client for it just before
 * (`../views/view-store.ts`, `refresh`), not because the command holds it.
 */
export function environmentActionCommand(actionType: string, parameters: JsonObject, ref: string | undefined, lasting: boolean, timeoutMs?: number): EnvironmentClientCommand {
  return {
    actionType,
    parameters,
    lasting,
    ...(ref === undefined ? {} : { target: { ref } }),
    ...(timeoutMs === undefined ? {} : { timeoutMs })
  };
}
