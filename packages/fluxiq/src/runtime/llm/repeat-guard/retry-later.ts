import { projectAutomationStudioFailureControlRecord } from "@fluxiq/contracts/automation";
import { AUTOMATION_STUDIO_LLM_EVIDENCE_MAX_REFUSED_REPEATS_IN_A_ROW } from "./feedback.ts";

/** Code of the view-not-settled transient refusal whose endless identical repeats must escalate. */
export const AUTOMATION_STUDIO_LLM_VIEW_NOT_SETTLED_CODE = "environment.view_not_settled";

export type AutomationStudioLlmRetryLaterContext = {
  /** Consecutive identical `environment.view_not_settled` failures observed on an unchanged view digest, including this call. */
  consecutiveUnchangedViewNotSettled?: number | undefined;
};

/** Whether a failed unacted call is a transient retryable `environment.view_not_settled` failure. */
export function automationStudioLlmFailureIsViewNotSettled(call: { failure?: unknown; effectApplied?: unknown; personNeeded?: unknown; resultCode?: unknown }): boolean {
  if (call.effectApplied !== false || call.personNeeded !== undefined) return false;
  const failure = projectAutomationStudioFailureControlRecord(call.failure);
  if (!(failure?.transient === true && failure.retryable === true && failure.effect === "unacted")) return false;
  const code = failure.code ?? (typeof call.resultCode === "string" ? call.resultCode : undefined);
  return code === AUTOMATION_STUDIO_LLM_VIEW_NOT_SETTLED_CODE;
}

/**
 * A validated temporary failure of a call that certainly did not act. Temporary
 * cause alone grants nothing: the producer must permit the unchanged retry,
 * report it unacted, and agree with the actual execution and person-needed
 * facts. Consecutive (`>= 3`) identical `environment.view_not_settled` failures on
 * an unchanged view digest stop being exempted so loop escalation can act.
 * Missing or malformed metadata remains a repeat to refuse.
 */
export function automationStudioLlmEvidenceRetriesLater(
  call: { failure?: unknown; effectApplied?: unknown; personNeeded?: unknown; resultCode?: unknown },
  context?: AutomationStudioLlmRetryLaterContext
): boolean {
  if (call.effectApplied !== false || call.personNeeded !== undefined) return false;
  const failure = projectAutomationStudioFailureControlRecord(call.failure);
  if (!(failure?.transient === true && failure.retryable === true && failure.effect === "unacted")) return false;
  if (
    automationStudioLlmFailureIsViewNotSettled(call)
    && context?.consecutiveUnchangedViewNotSettled !== undefined
    && context.consecutiveUnchangedViewNotSettled >= AUTOMATION_STUDIO_LLM_EVIDENCE_MAX_REFUSED_REPEATS_IN_A_ROW
  ) {
    return false;
  }
  return true;
}
