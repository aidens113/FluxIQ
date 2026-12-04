import type { ClientGatewayActionResultStatus } from "../../../client-gateway/action/index.ts";
import type { JsonValue } from "../../../core.ts";
import type { EnvironmentView } from "../../view.ts";

/** An action's outcome once the environment has read the reply. `personNeeded`: only a person can get past what it met, so Core asks one and no model is shown it. */
export type EnvironmentActionResult = {
  status: ClientGatewayActionResultStatus;
  view?: EnvironmentView;
  data?: JsonValue;
  message?: string;
  error?: string;
  personNeeded?: true;
};
