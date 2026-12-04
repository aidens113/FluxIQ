import type { AutomationStudioFailureRecord } from "@fluxiq/contracts/automation";
import type { ClientGatewayActionResult, ClientGatewayReconcileAnswer } from "@fluxiq/contracts/client-gateway";
import { readClientGatewayActionResult } from "../action-result-reading.ts";
import { CLIENT_GATEWAY_COMMAND_RUNNING_CODE, clientGatewayLostAnswerFailure } from "../lost-answer/index.ts";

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
 * the command when it sent it:
 *
 * - `landed`: the result the client kept, read as any result is (a lost answer
 *   included), so the caller gets the outcome it would have had and the act is
 *   never made a second time;
 * - `not_seen`: a failure that did nothing (`effect: "unacted"`, retryable), so
 *   the ordinary retry follows; the payload says `not_seen` for a domain that
 *   restates failures in its own codes;
 * - anything else, for an act that can last and for one that cannot:
 *   `timed_out`. What the command did is not known, so nothing here says it did
 *   nothing: its caller settles it by looking. One its client says is still
 *   running says so by its code (`CLIENT_GATEWAY_COMMAND_RUNNING_CODE`), since
 *   looking cannot settle what has not ended.
 *
 * With no answer at all -- no session of that client said it answers, so
 * nobody was asked -- a `timed_out` says nothing of what was asked.
 */
export function clientGatewayReconciledResult(commandId: string, answer: ClientGatewayReconcileAnswer | undefined, waitMs: number, lasting?: boolean): ClientGatewayActionResult {
  const failure = lasting === undefined ? {} : { failure: clientGatewayLostAnswerFailure(answer?.state === "running" ? CLIENT_GATEWAY_COMMAND_RUNNING_CODE : undefined) };
  const timedOut: ClientGatewayActionResult = { commandId, status: "timed_out", message: `Client action timed out after ${waitMs}ms.`, ...failure };
  if (!answer) return timedOut;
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
  return { ...timedOut, metadata: { reconciled: answer.state } };
}
