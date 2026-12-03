import type { AutomationStudioLlmEvidenceToolExecutionResult } from "../../../runtime/llm/index.ts";

/** A code as Core takes one on a call's diagnostic. */
const CODE = /^[A-Za-z0-9_.:-]{1,128}$/u;

/**
 * A call's answer, saying on its diagnostic, which Core records on the call and
 * shows no model, why the run's stored copy could not be kept (`reasons`, the
 * codes of the writes that failed). Nothing is said when every write was kept.
 */
export function environmentUnsavedDiagnostic(answer: AutomationStudioLlmEvidenceToolExecutionResult, reasons: readonly string[]): AutomationStudioLlmEvidenceToolExecutionResult {
  if (reasons.length === 0) return answer;
  const codes = [...new Set(reasons)].map((reason) => (CODE.test(reason) ? reason : "environment.run_views.store_failed"));
  return { ...answer, diagnostic: { ...answer.diagnostic, runViewsUnsaved: codes } };
}
