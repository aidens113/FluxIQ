import type { ClientGatewayActionResult } from "@fluxiq/contracts/client-gateway";
import type { ClientGatewayInFlightRecord } from "../../../reconcile/index.ts";

/**
 * The result reported for a command this client started and never answered:
 * the client stopped while it was being carried out, or its answer could not
 * be sent. It is never carried out again by this client. Whether it can make a
 * lasting change or not, nobody knows what it did, so it is `unknown` with its
 * effect ambiguous, and Core settles it by looking at what the environment
 * shows after it, never by a guess. The payload says what the client knows:
 * interrupted, effect unknown. It names the command and nothing the command
 * carried.
 */
export function environmentInterruptedResult(record: ClientGatewayInFlightRecord, completedAt: number): ClientGatewayActionResult {
  return {
    commandId: record.commandId,
    status: "unknown",
    startedAt: record.startedAt,
    completedAt,
    message: "This client stopped while the action was being carried out; whether it took effect is unknown, so it was not made again.",
    error: "environment_client.interrupted",
    failure: { category: "ambiguous_or_unknown", code: "environment_client.interrupted", retryable: false, stage: "execution", effect: "ambiguous" },
    payload: { commandId: record.commandId, actionType: record.actionType, status: "interrupted", effect: "unknown", startedAt: record.startedAt }
  };
}
