import type { AutomationStudioFailureRecord } from "@fluxiq/contracts/automation";
import type { AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../../runtime/llm/index.ts";
import type { EnvironmentNodeStatement } from "../statement.ts";

/**
 * The answer of a call that met what only a person can get past. Core puts it
 * to the person and never shows it to a model (`personNeeded`), and its draft
 * says how the step stands once they have: as done where it lasts or the client
 * says it was made, so it is not made again, and otherwise as nothing, so the
 * model, shown the view then, makes its call.
 */
export function environmentPersonCall(statement: EnvironmentNodeStatement, failure: AutomationStudioFailureRecord | undefined, lasting: boolean): Pick<AutomationStudioLlmEvidenceToolExecutionResult, "effectApplied" | "failure" | "personNeeded" | "draft"> {
  const made = failure?.effect === "ambiguous" || (lasting && failure?.effect !== "unacted");
  return {
    effectApplied: false,
    failure: failure ?? { category: "user_intervention_required", code: "environment.person_needed", retryable: false },
    personNeeded: true,
    draft: made ? { ...statement, proposes: true } : { actionId: statement.actionId, input: statement.input, effect: "observe", proposes: false }
  };
}
