/** A model call was attempted inside the offline engine (`./zero-calls.ts`): a defect in Core, never an outcome. */
export class AutomationStudioAnswerFirstOfflineModelCall extends Error {
  readonly name = "AutomationStudioAnswerFirstOfflineModelCall";

  constructor(readonly calls: number) {
    super(`offline_engine.model_call: the offline engine attempted ${calls} model call(s); it must make none`);
  }
}
