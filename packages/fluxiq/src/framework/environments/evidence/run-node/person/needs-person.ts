import type { AutomationStudioFailureRecord } from "@fluxiq/contracts/automation";
import type { EnvironmentActionResult } from "@fluxiq/contracts/environment-nodes";

/**
 * Whether only a person can get past what a call met: the environment's
 * reading of its client says so, or the client's own failure record does (what
 * Core reads a client's `person_needed` as).
 */
export function environmentNeedsPerson(result: Pick<EnvironmentActionResult, "personNeeded"> | undefined, failure: Pick<AutomationStudioFailureRecord, "category"> | undefined): boolean {
  return result?.personNeeded === true || failure?.category === "user_intervention_required";
}
