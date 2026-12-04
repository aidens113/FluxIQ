// What an answer says of an act its client went away in. The command may have reached the client before it went, and
// nothing answered for it, so unless the answer itself says nothing was done, whether it took effect is not known. Read as
// "it did not", the act record would let a lasting act be sent again blind; told as uncertain, the record holds it until
// its effect has been looked for, as it holds every act whose answer was lost.

import type { JsonValue } from "../../../../../core/index.ts";
import type { AutomationStudioHarnessOptionLoopBinding, AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../../runtime/llm/index.ts";
import type { AutomationStudioAnswerFirstAttemptRun } from "../attempt/index.ts";
import { automationStudioAnswerFirstClientMissing } from "./waits.ts";

type Execute = AutomationStudioHarnessOptionLoopBinding["executeTool"];

/** The word a domain answers an act left uncertain with (`runtime/answer-first/act-record/gate/read-answer.ts`). */
const UNCERTAIN = "outcome_uncertain";

/** `execute`, its answer told as uncertain where the client was there as it was sent and gone as it came back. `of` reads the attempt as it stands. */
export function automationStudioAnswerFirstLeftAnswers(of: () => Pick<AutomationStudioAnswerFirstAttemptRun, "clients">, execute: Execute): Execute {
  return async (call) => {
    const here = !automationStudioAnswerFirstClientMissing(of());
    const answer = await execute(call);
    return here && automationStudioAnswerFirstClientMissing(of()) && saysNothingOfItsEffect(answer) ? { ...answer, resultReason: UNCERTAIN } : answer;
  };
}

function saysNothingOfItsEffect(answer: JsonValue | AutomationStudioLlmEvidenceToolExecutionResult): answer is AutomationStudioLlmEvidenceToolExecutionResult {
  if (typeof answer !== "object" || answer === null || Array.isArray(answer) || answer.kind !== "llm_evidence_tool_execution") return false;
  const said = answer as AutomationStudioLlmEvidenceToolExecutionResult;
  return said.effectApplied !== true && said.failure?.effect !== "unacted" && said.failure?.certainNoEffect !== true;
}
