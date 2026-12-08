import type { JsonObject } from "../../../../../core/index.ts";
import { automationStudioFlowDraftFlowSignature } from "../../../../../runtime/flow-authoring/draft/index.ts";
import { AUTOMATION_STUDIO_LLM_EVIDENCE_COMPLETION_SENT_AGAIN_KEY } from "../../../../../runtime/llm/decision-handlers/index.ts";
import type { AutomationStudioAnswerFirstAttemptRun } from "../attempt/index.ts";
import { automationStudioAnswerFirstCompletionRefusedAgain } from "../loop-signal/index.ts";

type CheckResult = Awaited<ReturnType<AutomationStudioAnswerFirstAttemptRun["completion"]["check"]>>;
type Say = Parameters<typeof automationStudioAnswerFirstCompletionRefusedAgain>[0]["say"];

/**
 * Refuses `complete` (including `finish_with_best`) immediately before running the judge when `offlineFailedDraft`
 * holds a signature that still matches the current draft. Repeats climb the standard refusal ladder via `declaredRefusals`.
 */
export function automationStudioAnswerFirstOfflineFailedUnchanged(input: {
  run: Pick<AutomationStudioAnswerFirstAttemptRun, "steps" | "offlineFailedDraft" | "completion" | "decidedAt" | "tried" | "loopsCaught" | "refusalEndedRound" | "askPerson" | "stuck">;
  evidenceKey: string;
  declaredRefusals: WeakMap<object, string>;
  finishWithBest?: boolean | undefined;
  resultHolds: () => JsonObject;
  sentAgain: (issueCodes: readonly string[]) => string;
  say: Say;
}): CheckResult | undefined {
  const { run, evidenceKey, declaredRefusals, resultHolds, sentAgain, say } = input;
  if (run.offlineFailedDraft === undefined) return undefined;
  if (automationStudioFlowDraftFlowSignature(run.steps) !== run.offlineFailedDraft.signature) return undefined;

  const code = "answer_first.offline_failed_unchanged";
  const summary = run.offlineFailedDraft.failingSummary;
  const failingSteps = run.offlineFailedDraft.failures;
  const unchanged: Extract<CheckResult, { ok: false }> = {
    ok: false,
    issueCodes: [code],
    feedback: {
      code,
      ...(failingSteps?.length ? { failingSteps: [...failingSteps] } : {}),
      said: `The offline check failed on ${summary} and the draft is unchanged since that failure. Do not call complete again on the same unedited draft: use amend_draft to drop or fix the failing step (or core.run_offline after replacing a stale recording), then complete.`
    }
  };
  const { state } = run.completion;
  const sameEvidence = declaredRefusals.get(run) === evidenceKey;
  if (!sameEvidence) {
    declaredRefusals.set(run, evidenceKey);
    return unchanged;
  }
  state.refusedAgain += 1;
  const rung = automationStudioAnswerFirstCompletionRefusedAgain({
    times: state.refusedAgain,
    evidence: `${code}:${run.offlineFailedDraft.signature}`,
    iteration: run.decidedAt ?? 0,
    record: run.tried,
    caught: run.loopsCaught,
    say
  });
  if (rung === "steered") {
    return { ...unchanged, feedback: { ...unchanged.feedback, resultHolds: resultHolds(), [AUTOMATION_STUDIO_LLM_EVIDENCE_COMPLETION_SENT_AGAIN_KEY]: sentAgain(unchanged.issueCodes) } };
  }
  run.refusalEndedRound = true;
  if (rung === "ask_person") {
    run.askPerson = true;
    run.stuck = { finding: { pattern: "near_repeat", repeats: state.refusedAgain + 1, unchanged: ["rows", "acts", "draft"] }, completionRefused: { reason: unchanged.feedback.said as string } };
  }
  return { ok: true };
}
