import type { ClientGatewayActionResult } from "@fluxiq/contracts/client-gateway";

/**
 * The result for a command id that comes again after this client received it
 * and no longer holds its answer (a restart on storage that outlives the
 * client keeps the ids received, not the answers). It ran here once, so it is
 * never carried out again by this client, and as for an interrupted act
 * (`./interrupted.ts`) nobody knows what it did, whether it can last or not:
 * it is `unknown`, and Core settles it by looking.
 */
export function environmentAnswerNotKeptResult(commandId: string, at: number): ClientGatewayActionResult {
  return {
    commandId,
    status: "unknown",
    startedAt: at,
    completedAt: at,
    message: "This client already received this action and no longer holds its answer; it was not made again, and whether it took effect is unknown.",
    error: "environment_client.answer_not_kept",
    failure: { category: "ambiguous_or_unknown", code: "environment_client.answer_not_kept", retryable: false, stage: "execution", effect: "ambiguous" },
    payload: { commandId, status: "answer_not_kept", effect: "unknown" }
  };
}
