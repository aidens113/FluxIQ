/** Thrown where an attempt would go on with no client connected: its round, or the check it was about to make, ends there and the attempt waits (`./waits.ts`). */
export class AutomationStudioAnswerFirstClientLeft extends Error {
  readonly name = "AutomationStudioAnswerFirstClientLeft";

  constructor() {
    super("No client this attempt could act through is connected.");
  }
}
