import { projectAutomationStudioFailureControlRecord, type AutomationStudioFailureRecord } from "@fluxiq/contracts/automation";
import { environmentAnswerLost } from "./answer-lost.ts";
import { environmentCallDid, type EnvironmentCallDid, type EnvironmentCallOutcome } from "./did.ts";
import { environmentUncertainFailure } from "./uncertain.ts";

/** A call's outcome as Core's retry rule and its records read it. */
export type EnvironmentCallReading = {
  did: EnvironmentCallDid;
  /** The answer is missing: what the call came to can only be looked for. */
  lost: boolean;
  /** Why it did not work, and whether it may be made again; none for a call that was done, or for an answered failure whose client sent no record and which cannot last. */
  failure?: AutomationStudioFailureRecord;
};

/**
 * Reads one call's outcome, for every path that makes one.
 *
 * - A call refused before it was sent did nothing and is made again.
 * - A call whose answer was lost did nobody knows what, whether it can last or
 *   not. Its failure says so (`environmentUncertainFailure`), so it is settled by
 *   looking and never repeated on a guess. A read's is made again
 *   (`environmentLostReadFailure`), which is the caller's to say, as the action is.
 * - A call that was answered and cannot last is as retryable as its client says.
 * - A lasting call is made again only where it is known to have done nothing
 *   (`environmentCallDid`). Done, it is done whatever else its answer holds.
 *   Otherwise it is settled and kept as one whose answer was lost is, and stays
 *   on the record.
 */
export function readEnvironmentCallOutcome(node: string, call: EnvironmentCallOutcome): EnvironmentCallReading {
  const { outcome, consequences, result } = call;
  const did = environmentCallDid(call);
  if (outcome.status === "refused_unsent") return { did, lost: false, failure: { category: "action_failed", code: outcome.code, retryable: true, stage: "dispatch", effect: "unacted" } };
  if (outcome.status === "unanswered") return { did, lost: true, failure: environmentUncertainFailure(outcome) };
  if (did === "acted") return { did, lost: false };
  const said = projectAutomationStudioFailureControlRecord(outcome.result.failure);
  const status = result?.status ?? outcome.result.status;
  const lost = did === "unknown" && environmentAnswerLost(outcome.result, status);
  if (lost || (consequences.length > 0 && did === "unknown")) return { did, lost, failure: environmentUncertainFailure({ ...said, code: said?.code ?? `${node}.${status}` }) };
  return { did, lost, ...(said === undefined ? {} : { failure: said }) };
}
