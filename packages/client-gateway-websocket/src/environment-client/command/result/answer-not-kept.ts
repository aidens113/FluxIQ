import type { ClientGatewayActionResult } from "@fluxiq/contracts/client-gateway";

/**
 * The result for a command id that comes again after this client received it
 * and no longer holds its answer (a restart on storage that outlives the
 * client keeps the ids received, not the answers). It ran here once, so it is
 * never carried out again by this client. As for an interrupted act
 * (`./interrupted.ts`): an act known to make no lasting change (`committing`
 * false) is a retryable failure that did nothing, so Core's ordinary retry
 * follows; any other, or one whose kind was not kept, is `unknown`.
 */
export function environmentAnswerNotKeptResult(commandId: string, at: number, committing: boolean | undefined): ClientGatewayActionResult {
  const base = { commandId, startedAt: at, completedAt: at, error: "environment_client.answer_not_kept", payload: { commandId, status: "answer_not_kept", effect: "unknown" } };
  if (committing === false) {
    return {
      ...base,
      status: "failed",
      message: "This client already received this action and no longer holds its answer. The action changes nothing that lasts, so it may be made again.",
      failure: { category: "action_failed", code: "environment_client.answer_not_kept", retryable: true, stage: "execution", effect: "unacted" }
    };
  }
  return {
    ...base,
    status: "unknown",
    message: "This client already received this action and no longer holds its answer; it was not made again, and whether it took effect is unknown.",
    failure: { category: "ambiguous_or_unknown", code: "environment_client.answer_not_kept", retryable: false, stage: "execution", effect: "ambiguous" }
  };
}
