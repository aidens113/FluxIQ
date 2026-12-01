import type { ClientGatewayActionResultStatus } from "@fluxiq/contracts/client-gateway";
import type { JsonValue } from "@fluxiq/contracts/core";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";

/**
 * What a client's `perform` answers once it has done an action. `view` is the
 * settled view when the client has it; without one the helper captures a view
 * after the act. `data` is what a data action read. `status` defaults to
 * `succeeded`.
 */
export type EnvironmentActionOutcome = {
  status?: ClientGatewayActionResultStatus;
  view?: EnvironmentView;
  data?: JsonValue;
  message?: string;
  error?: string;
};
