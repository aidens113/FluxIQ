/**
 * The attempt's Flow has recordings and the offline engine could not run it on them (t1114, I-7): the run fails with the
 * cause, in Core's words, once the attempt's answer is stored (`../attempt/run-attempt.ts`), as the build's post-model check that
 * failed (`flow_bootstrap.post_provider_validation_failed`), which names this class. The chat has the cause itself
 * (`./activity.ts`). Never thrown where the engine is off or there is nothing to run on: those carry on with a plain note.
 */
export class AutomationStudioAnswerFirstOfflineEngineFailed extends Error {
  readonly name = "AutomationStudioAnswerFirstOfflineEngineFailed";
  readonly code = "answer_first.offline_engine_failed";

  constructor(readonly said: string) {
    super(`answer_first.offline_engine_failed: ${said}`);
  }
}
