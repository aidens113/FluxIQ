import type { AutomationStudioFailureRecord } from "@fluxiq/contracts/automation";
import type { ClientGatewayActionResult, ClientGatewayReconcileAnswer } from "@fluxiq/contracts/client-gateway";
import { readClientGatewayActionResult } from "../action-result-reading.ts";
import { clientGatewayLostNotLastingResult } from "./lost-not-lasting-result.ts";

// The payload marker a `not_seen` result carries, so a domain can restate it in its own record.
const NOT_SEEN_PAYLOAD_STATUS = "not_seen";

const NOT_SEEN_FAILURE: AutomationStudioFailureRecord = Object.freeze({
  category: "timeout",
  code: "client_gateway.command_not_seen",
  retryable: true,
  stage: "dispatch",
  effect: "unacted"
});

/**
 * The result a command whose answer never came is settled with, once its
 * client was asked what became of it (C8, B3). `lasting` is what Core said on
 * the command when it sent it, and settles whether the act may be made again:
 *
 * - `landed`: the result the client kept, read as any result is (a lost answer
 *   included), so the caller gets the outcome it would have had and the act is
 *   never made a second time;
 * - `not_seen`: a failure that did nothing (`effect: "unacted"`, retryable), so
 *   the ordinary retry follows; the payload says `not_seen` for a domain that
 *   restates failures in its own codes;
 * - anything else for an act sent as one that cannot last: making it again
 *   cannot do anything twice, so it is a retryable failure that did nothing, as
 *   for `not_seen`, with its own code and payload marker (`unknown_not_lasting`)
 *   so a domain can restate it by its own rule for which acts last;
 * - anything else for an act sent as one that can last: `timed_out`, whatever
 *   the client says of it, so the caller's effect check and its uncertain
 *   outcome follow and nothing is made again;
 * - a command that said neither: `unknown` with the client's `lasting: false`
 *   is as an act that cannot last, and anything else as one that can.
 *
 * With no answer at all -- no session of that client said it answers, so
 * nobody was asked -- a `timed_out` is unmarked.
 */
export function clientGatewayReconciledResult(commandId: string, answer: ClientGatewayReconcileAnswer | undefined, waitMs: number, lasting?: boolean): ClientGatewayActionResult {
  const timedOut: ClientGatewayActionResult = { commandId, status: "timed_out", message: `Client action timed out after ${waitMs}ms.` };
  if (!answer) return lasting === false ? clientGatewayLostNotLastingResult(commandId) : timedOut;
  if (answer.state === "landed" && answer.result) {
    const kept = readClientGatewayActionResult({ ...answer.result, commandId }, lasting).result;
    return { ...kept, metadata: { ...(kept.metadata ?? {}), reconciled: "landed" } };
  }
  if (answer.state === "not_seen") {
    const message = "The client never received this command, so it did not act; it may be sent again.";
    return {
      commandId,
      status: "failed",
      message,
      error: message,
      failure: { ...NOT_SEEN_FAILURE },
      payload: { status: NOT_SEEN_PAYLOAD_STATUS },
      metadata: { reconciled: "not_seen" }
    };
  }
  if (lasting === false || (lasting === undefined && answer.state === "unknown" && answer.lasting === false)) {
    return { ...clientGatewayLostNotLastingResult(commandId), metadata: { reconciled: answer.state } };
  }
  return { ...timedOut, metadata: { reconciled: answer.state } };
}
