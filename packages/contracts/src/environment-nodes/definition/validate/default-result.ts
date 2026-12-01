import type { EnvironmentActionReply, EnvironmentActionResult } from "../action/index.ts";

/** The result reading used when a definition gives none: the reply's view and data as they are. */
export function defaultEnvironmentResult(reply: EnvironmentActionReply): EnvironmentActionResult {
  const result: EnvironmentActionResult = { status: reply.status };
  if (reply.payload.view !== undefined) result.view = reply.payload.view;
  if (reply.payload.data !== undefined) result.data = reply.payload.data;
  if (reply.message !== undefined) result.message = reply.message;
  if (reply.error !== undefined) result.error = reply.error;
  return result;
}
