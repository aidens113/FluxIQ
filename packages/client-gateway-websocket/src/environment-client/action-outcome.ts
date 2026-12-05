import type { ClientGatewayActionResultStatus } from "@fluxiq/contracts/client-gateway";
import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";

/**
 * What a client's `perform` answers once it has done an action. `view` is the
 * settled view when the client has it; without one the helper captures a view
 * after the act. `data` is what a data action read. `status` defaults to
 * `succeeded`. `acted: false` with a status of `failed` says the host knows it
 * did nothing (the control was not there, the host refused it), so the action
 * may be tried again; without it, Core holds a failed action that could have
 * made a lasting change as one that may have made it.
 *
 * A result never names a secret value, or the value of an attribute the
 * environment does not show to the model. The helper holds to that whatever
 * `perform` writes: `message`, `error` and every string in `data` that repeats
 * such a value from a screen this client captured is replaced whole by a fixed
 * sentence before it leaves, and a thrown error's text likewise.
 */
export type EnvironmentActionOutcome = {
  status?: ClientGatewayActionResultStatus;
  acted?: false;
  view?: EnvironmentView;
  data?: JsonValue;
  /** Optional non-secret confirmation facts about what the action did, shown to the model after screening. */
  facts?: JsonObject;
  message?: string;
  error?: string;
};
