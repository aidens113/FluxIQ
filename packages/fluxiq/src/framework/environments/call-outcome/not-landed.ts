import type { AutomationStudioFailureRecord } from "@fluxiq/contracts/automation";

/** The failure of a lost call that was looked for, and that the look shows did nothing: it may be made again. */
export function environmentNotLandedFailure(lost: Pick<AutomationStudioFailureRecord, "code"> | undefined): AutomationStudioFailureRecord {
  return { category: "unexpected_state", code: lost?.code ?? "environment.answer_lost", retryable: true, stage: "dispatch", effect: "unacted", certainNoEffect: true };
}
