import type { ClientGatewayActionResult } from "@fluxiq/contracts/client-gateway";

/**
 * The result for a command this client refused before it did anything: an
 * action it does not declare, or parameters that do not fit. It did nothing,
 * and sending it again as it is would be refused again.
 */
export function environmentRefusedResult(commandId: string, at: number, error: string, message: string): ClientGatewayActionResult {
  return {
    commandId,
    status: "failed",
    startedAt: at,
    completedAt: at,
    error,
    message,
    failure: { category: "graph_validation_or_unknown_node", code: error, retryable: false, stage: "dispatch", effect: "unacted" }
  };
}
