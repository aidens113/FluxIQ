import type { AutomationStudioLlmDiagnosisFields } from "../../llm/index.ts";
import type { AutomationStudioResultVerdict } from "../contracts/index.ts";
import { automationStudioResultVerifyDiagnosisDefects, type AutomationStudioDefectVerificationSummary } from "./verify-defects.ts";

/** Whether a judge reply answered `"no"` while having zero verified defects and needing neither exploration nor patch. */
export function automationStudioDiagnosisIsContradictoryNo(
  diagnosis: AutomationStudioLlmDiagnosisFields | undefined,
  summary?: AutomationStudioDefectVerificationSummary
): boolean {
  if (diagnosis?.answersRequest !== "no" || !Array.isArray(diagnosis.defects)) return false;
  if (diagnosis.explorationNeeded === true || diagnosis.patchNeeded === true) return false;
  const verified = summary
    ? automationStudioResultVerifyDiagnosisDefects(diagnosis, summary).defects
    : diagnosis.defects;
  if (verified.length > 0) return false;
  const droppedAny = verified.length < diagnosis.defects.length;
  return droppedAny || (diagnosis.explorationNeeded === false && diagnosis.patchNeeded === false);
}

/** The verdict a model's `answersRequest` field carries, normalizing contradictory or mechanically unverified nos and anything else to `unsure`. */
export function automationStudioResultVerdictFromDiagnosis(
  diagnosis: AutomationStudioLlmDiagnosisFields | undefined,
  summary?: AutomationStudioDefectVerificationSummary
): AutomationStudioResultVerdict {
  if (diagnosis?.answersRequest === "yes") return "answers";
  if (diagnosis?.answersRequest === "no") return automationStudioDiagnosisIsContradictoryNo(diagnosis, summary) ? "unsure" : "does_not_answer";
  return "unsure";
}
