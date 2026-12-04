import { projectAutomationStudioFailureControlRecord, type AutomationStudioFailureRecord } from "@fluxiq/contracts/automation";
import { environmentCallDid, type EnvironmentCallDid, type EnvironmentCallOutcome } from "./did.ts";
import { environmentUncertainFailure } from "./uncertain.ts";

/** A call's outcome as Core's retry rule and its records read it. */
export type EnvironmentCallReading = {
  did: EnvironmentCallDid;
  /** The answer is missing: what the call came to can only be looked for. */
  lost: boolean;
  /** Why it did not work, and whether it may be made again; none for a call that was done, or for a failure whose client sent no record and which cannot last. */
  failure?: AutomationStudioFailureRecord;
};

/**
 * Reads one call's outcome, for every path that makes one.
 *
 * - A call refused before it was sent did nothing and is made again.
 * - A call that cannot last is as retryable as its client says, and one whose
 *   answer was lost is made again: that cannot do anything twice.
 * - A lasting call is made again only where it is known to have done nothing
 *   (`environmentCallDid`). Done, it is done whatever else its answer holds.
 *   Otherwise its failure says so (`environmentUncertainFailure`), so it is
 *   settled by looking, stays on the record, and is never repeated on a guess.
 */
export function readEnvironmentCallOutcome(node: string, call: EnvironmentCallOutcome): EnvironmentCallReading {
  const { outcome, consequences, result } = call;
  const did = environmentCallDid(call);
  if (outcome.status === "refused_unsent") return { did, lost: false, failure: { category: "action_failed", code: outcome.code, retryable: true, stage: "dispatch", effect: "unacted" } };
  const lasting = consequences.length > 0;
  if (outcome.status === "unanswered") return { did, lost: true, failure: lasting ? environmentUncertainFailure(outcome) : lostNotLasting(outcome.code) };
  if (did === "acted") return { did, lost: false };
  const said = projectAutomationStudioFailureControlRecord(outcome.result.failure);
  const status = result?.status ?? outcome.result.status;
  const silent = status === "unknown" || status === "timed_out";
  const code = said?.code ?? `${node}.${status}`;
  if (lasting && did === "unknown") return { did, lost: silent, failure: environmentUncertainFailure({ ...said, code }) };
  if (said !== undefined) return { did, lost: false, failure: said };
  return silent ? { did, lost: true, failure: lostNotLasting(code) } : { did, lost: false };
}

/** The lost answer of a call that cannot last: made again, it cannot do anything twice, which is what the record says of it. */
function lostNotLasting(code: string): AutomationStudioFailureRecord {
  return { category: "ambiguous_or_unknown", code, retryable: true, stage: "dispatch", effect: "unacted" };
}
