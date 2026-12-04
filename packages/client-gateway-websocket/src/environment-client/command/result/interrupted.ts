import type { ClientGatewayActionResult } from "@fluxiq/contracts/client-gateway";
import type { ClientGatewayInFlightRecord } from "../../../reconcile/index.ts";

/**
 * The result reported for a command this client started and never answered:
 * the client stopped while it was being carried out, or its answer could not
 * be sent. It is never carried out again by this client. What is said of it
 * follows what Core sent with the command and this client recorded:
 *
 * - an act that can make a lasting change (`record.committing`) is `unknown`
 *   with its effect ambiguous: the client cannot rule out that it landed, and
 *   Core never makes it again blindly;
 * - any other act is a retryable failure that did nothing (`unacted`): making
 *   it again cannot do anything twice, so Core's ordinary retry follows.
 *
 * Either way the payload says what the client knows: interrupted, effect
 * unknown. It names the command and nothing the command carried.
 */
export function environmentInterruptedResult(record: ClientGatewayInFlightRecord, completedAt: number): ClientGatewayActionResult {
  const base = {
    commandId: record.commandId,
    startedAt: record.startedAt,
    completedAt,
    error: "environment_client.interrupted",
    payload: { commandId: record.commandId, actionType: record.actionType, status: "interrupted", effect: "unknown", startedAt: record.startedAt }
  };
  if (!record.committing) {
    return {
      ...base,
      status: "failed",
      message: "This client stopped while the action was being carried out. The action changes nothing that lasts, so it may be made again.",
      failure: { category: "action_failed", code: "environment_client.interrupted", retryable: true, stage: "execution", effect: "unacted" }
    };
  }
  return {
    ...base,
    status: "unknown",
    message: "This client stopped while the action was being carried out, and the action can make a lasting change; whether it took effect is unknown, so it was not made again.",
    failure: { category: "ambiguous_or_unknown", code: "environment_client.interrupted", retryable: false, stage: "execution", effect: "ambiguous" }
  };
}
