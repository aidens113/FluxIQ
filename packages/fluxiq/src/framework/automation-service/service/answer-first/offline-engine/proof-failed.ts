/**
 * The engine ran the attempt's Flow on its recordings and the Flow failed on some, with nothing left to repair it (t1182
 * follow-up; user, 2026-11-30: "if it just did exploration, tries offline engine runs, and cant then that IS a failure").
 * The attempt keeps the result it reached, so the person still gets it, and its run fails with this cause once that
 * answer is stored (`../attempt/run-attempt.ts`), through the same post-model check as an engine that could not run at all
 * (`./failed.ts`). Wave 6 (t1174) ended such an attempt as `budget_out`, which said the money ran out when it had not.
 */
export class AutomationStudioAnswerFirstOfflineProofFailed extends Error {
  readonly name = "AutomationStudioAnswerFirstOfflineProofFailed";
  readonly code = "answer_first.offline_proof_failed";

  constructor(readonly said: string) {
    super(`answer_first.offline_proof_failed: ${said}`);
  }
}
