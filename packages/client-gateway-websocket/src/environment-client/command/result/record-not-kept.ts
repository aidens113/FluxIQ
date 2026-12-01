import type { ClientGatewayActionResult } from "@fluxiq/contracts/client-gateway";

/**
 * The result for a command this client did not carry out because it could not
 * keep its record first, and its act can make a lasting change: carried out
 * unrecorded, a lost answer could later read as never received, and Core
 * might make it twice. It did nothing, so it is a retryable failure.
 */
export function environmentRecordNotKeptResult(commandId: string, at: number): ClientGatewayActionResult {
  return {
    commandId,
    status: "failed",
    startedAt: at,
    completedAt: at,
    message: "This client could not keep its record of the action before carrying it out, so it did not carry it out. It may be made again.",
    error: "environment_client.record_not_kept",
    failure: { category: "action_failed", code: "environment_client.record_not_kept", retryable: true, stage: "dispatch", effect: "unacted" },
    payload: { commandId, status: "record_not_kept" }
  };
}
