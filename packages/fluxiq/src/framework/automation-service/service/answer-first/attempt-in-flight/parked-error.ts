// Why an attempt whose host took its place back stops (`./place.ts`): the reason its closing signal carries. Like a
// closing service's (`./closed-error.ts`) it is neither a Stop nor a failure of the task: the attempt keeps its row as it
// stands, unended, and is carried on from it (`../carry-on/`). So it is not an `AbortError`, which a person's Stop is.

export class AutomationStudioTaskAttemptParked extends Error {
  readonly code = "answer_first.parked";

  constructor() {
    super("This task was held, or waited for an answer, for a long time and was set aside, so its place could be given to other work. Everything it did is kept, and it can carry on from there.");
    this.name = "AutomationStudioTaskAttemptParked";
  }
}
