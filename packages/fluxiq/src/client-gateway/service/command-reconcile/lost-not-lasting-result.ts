import type { AutomationStudioFailureRecord } from "@fluxiq/contracts/automation";
import type { ClientGatewayActionResult, ClientGatewayLostAnswerMarker } from "@fluxiq/contracts/client-gateway";

// The payload marker the result carries, so a domain can restate it by its own rule.
const MARKER: ClientGatewayLostAnswerMarker = "unknown_not_lasting";

const FAILURE: AutomationStudioFailureRecord = Object.freeze({
  category: "timeout",
  code: "client_gateway.command_unknown_not_lasting",
  retryable: true,
  stage: "dispatch",
  effect: "unacted"
});

/**
 * The result of a command whose answer was lost and whose act cannot make a
 * lasting change: making it again cannot do anything twice, so it is a
 * retryable failure that did nothing, and the ordinary retry follows.
 */
export function clientGatewayLostNotLastingResult(commandId: string): ClientGatewayActionResult {
  const message = "The client cannot say what became of this command, and the act changes nothing that lasts, so it may be sent again.";
  return { commandId, status: "failed", message, error: message, failure: { ...FAILURE }, payload: { status: MARKER } };
}
