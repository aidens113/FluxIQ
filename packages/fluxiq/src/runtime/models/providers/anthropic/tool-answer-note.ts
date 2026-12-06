import { AUTOMATION_STUDIO_ANTHROPIC_JUDGE_ANSWER_TOOL } from "./judge-answer-tool.ts";

const ANSWER = AUTOMATION_STUDIO_ANTHROPIC_JUDGE_ANSWER_TOOL.name;
const JSON_ASK = "Answer the same question again with exactly one JSON object of the outputSchema and nothing before or after it, every quote and backslash inside its strings escaped.";
const TOOL_ASK = `Answer the same question again by calling ${ANSWER} once with that JSON object of the judge's outputSchema as its whole input, never as raw JSON text.`;

/** Rewrites the JSON-text re-ask note for a continuing judge that answers by calling `core_check_answer`. */
export function automationStudioAnthropicToolAnswerNote(note: string): string {
  return note
    .replace(JSON_ASK, TOOL_ASK)
    .replace("by sending your answer again with exactly what is named above fixed;", `by calling ${ANSWER} again with exactly what is named above fixed;`)
    .replace("by sending the smallest answer the outputSchema takes,", `by calling ${ANSWER} with the smallest answer the outputSchema takes,`);
}
