import type { ClientGatewayActionResult } from "@fluxiq/contracts/client-gateway";
import type { ClientGatewayInFlightRecord } from "../../../reconcile/index.ts";

/**
 * The result reported for a command this client started and never answered:
 * the client stopped while it was being carried out, or its answer could not
 * be sent. Whether the act took effect is unknown, so it is `unknown` with its
 * effect ambiguous, whatever kind of act it was: the client cannot rule out
 * that it landed, and Core never makes it again blindly. It names the command
 * and nothing the command carried.
 */
export function environmentInterruptedResult(record: ClientGatewayInFlightRecord, completedAt: number): ClientGatewayActionResult {
  const message = record.committing
    ? "This client stopped while the action was being carried out, and the action can make a lasting change; whether it took effect is unknown, so it was not made again."
    : "This client stopped while the action was being carried out; whether it took effect is unknown, so it was not made again.";
  return {
    commandId: record.commandId,
    status: "unknown",
    startedAt: record.startedAt,
    completedAt,
    message,
    error: "environment_client.interrupted",
    failure: { category: "ambiguous_or_unknown", code: "environment_client.interrupted", retryable: false, stage: "execution", effect: "ambiguous" },
    payload: { commandId: record.commandId, actionType: record.actionType, status: "interrupted", effect: "unknown", startedAt: record.startedAt }
  };
}
