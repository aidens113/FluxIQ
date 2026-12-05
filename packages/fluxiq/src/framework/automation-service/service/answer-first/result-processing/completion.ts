// The task's result processing declared by the completion itself (t1144).
//
// A completion carries `processing`, the member `core.set_result_processing` takes (`runtime/llm/evidence-loop-decision.ts`).
// It is applied here, before the completion is checked, by the same call the tool is answered with (`./processing.ts`), so a
// completion with a valid declaration is judged at once and one with an invalid declaration is refused with the tool's own
// reasons: the next completion carries a corrected one. **No call is ever withheld from the model:** a run in its wrap-up,
// where no tool runs, finishes the same way as any other, which a refusal pointing at the tool could not let it do.
//
// Words name rows and columns, never a page, a site or a task (AGENTS.md: guidance never teaches to the test).
import type { JsonObject } from "../../../../../core/index.ts";
import { AUTOMATION_STUDIO_LLM_SET_RESULT_PROCESSING_TOOL_ID, type AutomationStudioLlmEvidenceCompletionCheck } from "../../../../../runtime/llm/index.ts";
import { automationStudioAnswerFirstResultProcessingCall } from "./processing.ts";

type Call = Parameters<typeof automationStudioAnswerFirstResultProcessingCall>[0];

/**
 * What a completion's `processing` is: optional in the decision schema once the task tracks a declaration, and never
 * flipped mid-round between `"required"` and `"optional"` when `core.set_result_processing` runs -- because `tools`
 * render ahead of `system` in Anthropic's cached prefix, changing `required` mid-round invalidates the prompt cache
 * for every remaining decision (t1147). While no declaration is held, completion itself still refuses with
 * `answer_first.processing_declaration_missing` (`../result-feed/stage.ts`).
 */
export function automationStudioAnswerFirstCompletionProcessing(_run: Pick<Call, "result">): "optional" {
  return "optional";
}

/** The codes the tool answers a declaration it refuses with: the declaration is not held, and the completion is not checked. */
const REFUSED: ReadonlySet<string> = new Set(["result_processing.invalid", "result_processing.missing"]);

/**
 * Applies the declaration a completion carried, as the tool would. A refusal where it was refused (with the tool's reasons),
 * nothing where it was applied or the completion carried none: the check then reads the declaration the attempt holds.
 */
export function automationStudioAnswerFirstApplyCompletionProcessing(run: Call, callId: string, processing: JsonObject | undefined): Extract<AutomationStudioLlmEvidenceCompletionCheck, { ok: false }> | undefined {
  if (processing === undefined) return undefined;
  const answer = automationStudioAnswerFirstResultProcessingCall(run, { callId, toolId: AUTOMATION_STUDIO_LLM_SET_RESULT_PROCESSING_TOOL_ID, value: processing });
  const code = answer.resultCode;
  if (code === undefined || !REFUSED.has(code)) return undefined;
  const evidence = answer.evidence as JsonObject;
  const said = typeof evidence.said === "string" ? evidence.said : "";
  return { ok: false, issueCodes: [code], feedback: { ...evidence, said: `The processing in this completion was not set. ${said} Complete again with a corrected processing.`.replace("  ", " ") } };
}
