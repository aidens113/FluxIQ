import type { AutomationStudioLlmDiagnosisFields } from "../../llm/index.ts";
import type { AutomationStudioResultVerdict } from "../contracts/index.ts";

/** Whether a judge reply answered `"no"` while also declaring zero defects and needing neither exploration nor patch. */
export function automationStudioDiagnosisIsContradictoryNo(diagnosis: AutomationStudioLlmDiagnosisFields | undefined): boolean {
  return diagnosis?.answersRequest === "no"
    && Array.isArray(diagnosis.defects)
    && diagnosis.defects.length === 0
    && diagnosis.explorationNeeded === false
    && diagnosis.patchNeeded === false;
}

/** The verdict a model's `answersRequest` field carries, normalizing contradictory empty nos and anything else to `unsure`. */
export function automationStudioResultVerdictFromDiagnosis(diagnosis: AutomationStudioLlmDiagnosisFields | undefined): AutomationStudioResultVerdict {
  if (diagnosis?.answersRequest === "yes") return "answers";
  if (diagnosis?.answersRequest === "no") return automationStudioDiagnosisIsContradictoryNo(diagnosis) ? "unsure" : "does_not_answer";
  return "unsure";
}
