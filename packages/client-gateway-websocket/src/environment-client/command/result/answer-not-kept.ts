import type { ClientGatewayActionResult } from "@fluxiq/contracts/client-gateway";

/**
 * The result for a command id that comes again after this client answered it
 * and no longer holds that answer: it ran here once, so it is never carried
 * out again, and what became of it is reported as unknown.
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
