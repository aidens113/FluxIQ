import { projectAutomationStudioFailureControlRecord } from "@fluxiq/contracts/automation";
import { clientGatewayLostAnswerMarker } from "@fluxiq/contracts/client-gateway";
import type { EnvironmentActionResult } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentClientOutcome } from "../client/index.ts";

/** What a call did: it was made, it did nothing, or nobody can say. */
export type EnvironmentCallDid = "acted" | "nothing" | "unknown";

/**
 * One call that came to something: the consequences it was gated on (none: it
 * cannot last), what its port answered, and the environment's own reading of the
 * client's answer (`environment.result`), where the client answered.
 */
export type EnvironmentCallOutcome = {
  consequences: readonly string[];
  outcome: EnvironmentClientOutcome;
  result?: Pick<EnvironmentActionResult, "status"> | undefined;
};

/**
 * What a call did, by its answer alone.
 *
 * - `acted`: the environment reads its client as saying it was done. What else
 *   the answer holds (data that reads as no rows, rows streamed where nobody can
 *   read them) does not change that.
 * - `nothing`: only where somebody who can know says so. Core's gateway does,
 *   of a command it refused before sending (`refused_unsent`, and the record of
 *   a command refused before its send) and of one its client never received
 *   (`not_seen`, which the client answers only where what it keeps reaches back
 *   far enough, and refuses from then on). The client does, in a failure record
 *   stating `unacted`, of a command it refused before acting, or of an act it
 *   made and saw refused.
 * - `unknown`: everything else. A failure with no record, or with one that does
 *   not state the effect, is a client that did not say. An answer it lost
 *   (`clientGatewayLostAnswerMarker`) is a client that cannot say: the record
 *   beside it is its word on making the call again, so it counts only for a call
 *   that cannot last, where making it again cannot do anything twice.
 */
export function environmentCallDid({ consequences, outcome, result }: EnvironmentCallOutcome): EnvironmentCallDid {
  if (outcome.status === "refused_unsent") return "nothing";
  if (outcome.status === "unanswered") return "unknown";
  const answer = outcome.result;
  const status = result?.status ?? answer.status;
  if (status === "succeeded") return "acted";
  // Done by its client's word, and not by the environment's: neither can be taken alone.
  if (answer.status === "succeeded") return "unknown";
  if (consequences.length > 0 && (answer.status === "unknown" || answer.status === "timed_out" || clientGatewayLostAnswerMarker(answer.payload) !== undefined)) return "unknown";
  return projectAutomationStudioFailureControlRecord(answer.failure)?.effect === "unacted" ? "nothing" : "unknown";
}
