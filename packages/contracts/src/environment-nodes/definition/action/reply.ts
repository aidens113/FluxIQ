import type { ClientGatewayActionResultStatus } from "../../../client-gateway/action/index.ts";
import type { JsonValue } from "../../../core.ts";
import type { EnvironmentView } from "../../view.ts";

/** What a client answers to an action, as `client.action_result` carries it. */
export type EnvironmentActionReply = {
  status: ClientGatewayActionResultStatus;
  payload: { view?: EnvironmentView; data?: JsonValue };
  message?: string;
  error?: string;
};
