import type { JsonObject } from "../../../core/index.ts";
import type { AutomationStudioLlmEvidenceToolExecutionResult } from "../../../runtime/llm/index.ts";

/** A call refused before anything reached the client: the model reads the code and why. */
export function environmentRefusal(code: string, message: string, extra: JsonObject = {}): AutomationStudioLlmEvidenceToolExecutionResult {
  return { kind: "llm_evidence_tool_execution", evidence: { ok: false, code, message, ...extra }, effectApplied: false, resultCode: code };
}
