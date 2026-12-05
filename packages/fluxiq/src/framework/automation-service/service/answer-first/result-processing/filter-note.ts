import type { JsonObject } from "../../../../../core/index.ts";
import type { AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../../runtime/llm/index.ts";

const ROW_FILTER_REPEAT_NOTE = "Result processing shapes only the final answer table and never filters which rows repeat over visits; narrow the source list with the environment's filter controls before reading if a repeat loop must act only on matching rows.";

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasFilterCriteria(value: unknown): boolean {
  if (!isObject(value)) return false;
  for (const key of ["where", "anyOf", "compare"] as const) {
    const entry = value[key];
    if (Array.isArray(entry) && entry.length > 0) return true;
  }
  return false;
}

/**
 * Adds a concise note to `core.set_result_processing` responses when row-filtering
 * criteria (`where` / `anyOf` / `compare`) are set, clarifying that result processing
 * never filters `repeat over` execution rows.
 */
export function automationStudioAnswerFirstWithRowFilterNote(
  answer: AutomationStudioLlmEvidenceToolExecutionResult,
  value: JsonObject
): AutomationStudioLlmEvidenceToolExecutionResult {
  if (value.clear === true || answer.resultCode !== "result_processing.set" || !isObject(answer.evidence) || answer.evidence.ok !== true) {
    return answer;
  }
  if (!hasFilterCriteria(value.process) && !hasFilterCriteria(answer.evidence.set)) return answer;
  const existingNote = typeof answer.evidence.note === "string" ? answer.evidence.note.trim() : "";
  const note = existingNote ? `${existingNote} ${ROW_FILTER_REPEAT_NOTE}` : ROW_FILTER_REPEAT_NOTE;
  return { ...answer, evidence: { ...answer.evidence, note } };
}
