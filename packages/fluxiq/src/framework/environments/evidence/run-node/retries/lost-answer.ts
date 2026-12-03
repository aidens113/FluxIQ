import type { AutomationStudioFailureRecord } from "@fluxiq/contracts/automation";

/**
 * A command whose answer never came, as Core's retry rule reads it. A lasting
 * act is said to be ambiguous, so it is settled by looking (`../effect/`) and
 * never made again on a guess; any other act is tried again (user, 2026-10-07).
 */
export function environmentLostAnswerFailure(code: string, lasting: boolean): AutomationStudioFailureRecord {
  return lasting
    ? { category: "ambiguous_or_unknown", code, retryable: false, stage: "dispatch", effect: "ambiguous" }
    : { category: "ambiguous_or_unknown", code, retryable: true, stage: "dispatch" };
}
