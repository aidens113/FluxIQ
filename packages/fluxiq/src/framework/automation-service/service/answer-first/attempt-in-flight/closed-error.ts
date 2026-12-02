// Why a closing service's attempts stop (`./close.ts`): the reason its closing signal carries, so a wait, a model call
// or a call to the target let go for it says so, and the refusal of an attempt asked of a service that has started to
// close. It is not a Stop and not a failure of the task: a stopped attempt answers with its row waiting to be carried
// on (`../attempt/run-attempt.ts`). So it is not an `AbortError`, which a person's Stop is (`../attempt/stop-answer.ts`).

export class AutomationStudioTaskAttemptClosed extends Error {
  readonly code = "answer_first.core_closing";

  constructor() {
    super("FluxIQ is shutting down, so this task did not start. Ask again once FluxIQ is back.");
    this.name = "AutomationStudioTaskAttemptClosed";
  }
}
