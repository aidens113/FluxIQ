import type { ClientGatewayActionResult } from "@fluxiq/contracts/client-gateway";
import type { EnvironmentActionReply } from "@fluxiq/contracts/environment-nodes";
import { isEnvironmentView } from "./is-view.ts";

/**
 * A client's `client.action_result` as the environment's `result` reads it:
 * its status, message and error, and the `view` and `data` of its payload. A
 * `view` without a view's shape is left out, so the newest good view stands.
 */
export function environmentActionReply(answer: ClientGatewayActionResult): EnvironmentActionReply {
  const view = answer.payload?.view;
  const data = answer.payload?.data;
  return {
    status: answer.status,
    payload: { ...(isEnvironmentView(view) ? { view } : {}), ...(data === undefined ? {} : { data }) },
    ...(answer.message === undefined ? {} : { message: answer.message }),
    ...(answer.error === undefined ? {} : { error: answer.error })
  };
}
