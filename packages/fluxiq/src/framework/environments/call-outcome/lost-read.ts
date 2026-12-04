import type { AutomationStudioFailureRecord } from "@fluxiq/contracts/automation";
import { environmentCallRunning } from "./running.ts";

/**
 * The failure of a lost call that only reads: there is nothing to look for, and
 * reading again does nothing twice, so it is made again. One its client is still
 * running is not.
 */
export function environmentLostReadFailure(lost: Pick<AutomationStudioFailureRecord, "code"> | undefined): AutomationStudioFailureRecord {
  return { category: "timeout", code: lost?.code ?? "environment.answer_lost", retryable: !environmentCallRunning(lost), stage: "dispatch" };
}
