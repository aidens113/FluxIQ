import type { ClientGatewayActionResult } from "@fluxiq/contracts/client-gateway";

/**
 * The result for a command that did not say whether its act can make a lasting
 * change (`ClientGatewayActionCommand.lasting`). Nothing here may decide that,
 * so the command is not carried out: the server sent a command this client
 * cannot answer for, and sending it again as it is would be refused again.
 */
export function environmentLastingMissingResult(commandId: string, at: number): ClientGatewayActionResult {
  return {
    commandId,
    status: "failed",
    startedAt: at,
    completedAt: at,
    message: "The command did not say whether its action can make a lasting change, so it was not carried out.",
    error: "environment_client.lasting_missing",
    failure: { category: "action_failed", code: "environment_client.lasting_missing", retryable: false, stage: "dispatch", effect: "unacted" },
    payload: { commandId, status: "lasting_missing" }
  };
}
