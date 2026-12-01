import type { ClientGatewayActionResult } from "@fluxiq/contracts/client-gateway";

/**
 * The result a late copy of a command is refused with after this client told
 * Core it never received it (`not_seen`): Core may already have made the act
 * again, so the copy is never carried out, and it did nothing.
 */
export function environmentNotSeenResult(commandId: string, at: number): ClientGatewayActionResult {
  return {
    commandId,
    status: "failed",
    startedAt: at,
    completedAt: at,
    message: "This client had already told FluxIQ it never received this action, so this late copy was not carried out.",
    error: "environment_client.not_seen",
    failure: { category: "action_failed", code: "environment_client.not_seen", retryable: true, stage: "dispatch", effect: "unacted" },
    payload: { commandId, status: "not_seen" }
  };
}
