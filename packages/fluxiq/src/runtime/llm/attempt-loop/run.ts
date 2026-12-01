// Every round shares attempt identity and tried-work history, while keeping the same starting model.
// Each loop runs as a run (`../run-end/`): the outermost loop in an async chain opens it, a loop
// inside another joins it, and what a domain asked to release for the run is released when it ends.
import type { AutomationStudioLlmEvidenceLoopResult } from "../evidence-loop/index.ts";
import type { AutomationStudioLlmEvidenceLoopInput } from "../loop-configuration.ts";
import { automationStudioLlmLoopDecisionOffered } from "../loop-decision/index.ts";
import { automationStudioLlmLoopAttemptRecord } from "../repeat-guard/index.ts";
import { automationStudioLlmModelLadderFrame, runWithAutomationStudioLlmModelLadder } from "../role-routing/index.ts";
import { automationStudioLlmWithinRun } from "../run-end/index.ts";

type Loop = (input: AutomationStudioLlmEvidenceLoopInput) => Promise<AutomationStudioLlmEvidenceLoopResult>;

export async function automationStudioLlmEvidenceLoopInAttempt(given: AutomationStudioLlmEvidenceLoopInput, loop: Loop): Promise<AutomationStudioLlmEvidenceLoopResult> {
  const enclosing = automationStudioLlmModelLadderFrame();
  const record = given.attemptRecord ?? automationStudioLlmLoopAttemptRecord(undefined, enclosing ? { ladder: enclosing } : undefined);
  const input = automationStudioLlmLoopDecisionOffered({ ...given, attemptRecord: record });
  return await automationStudioLlmWithinRun(async () => await runWithAutomationStudioLlmModelLadder(record.ladder, async () => await loop(input)));
}
