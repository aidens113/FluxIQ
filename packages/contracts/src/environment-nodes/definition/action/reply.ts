import type { ClientGatewayActionResultStatus } from "../../../client-gateway/action/index.ts";
import type { JsonValue } from "../../../core.ts";
import type { EnvironmentView } from "../../view.ts";

/**
 * What a client answers to an action, as `client.action_result` carries it.
 * A client that meets what only a person can get past (a check, a sign-in)
 * reports `person_needed`, which Core reads as `failed` with `personNeeded`.
 */
export type EnvironmentActionReply = {
  status: ClientGatewayActionResultStatus;
  payload: { view?: EnvironmentView; data?: JsonValue };
  message?: string;
  error?: string;
  personNeeded?: true;
};
