// What the run's asks of its model have come to, whichever decision, check or
// round each was made for (t1131 finding 5).
//
// A failed ask and the next one are always a wait apart. Inside one call the call
// takes it (`./call.ts`). Between two, the one that failed has ended and nothing
// may have waited: a check that got no answer goes back to the decisions, a round
// ends and another starts, a saved Flow's check hands over to them. So the run
// owes the wait, and the next call to be made takes it before it sends anything.
// The wait is the one schedule's, and it goes on from where the run's failures
// left it: a new call, decision or round does not start it over. A reply does.

import type { normalizedAutomationStudioLlmProviderFailure } from "../failures/index.ts";

/** What an ask failed on, for the words its wait is said in. */
type Failure = Pick<ReturnType<typeof normalizedAutomationStudioLlmProviderFailure>, "code" | "thrown">;
type Owed = { earlier: number; failure: Failure; why: "no_answer" | "unusable" };

/** What a reply that could not be used is, where its own code is not at hand. */
const UNUSABLE: Failure = { code: "llm.provider_malformed_response" };

export class AutomationStudioLlmRunAsks {
  /** Asks in a row that got no reply. */
  unansweredInARow = 0;
  private owing: Owed | undefined;

  /** An ask got no reply: its wait is owed until one is taken. */
  unanswered(failure: Failure): void {
    this.unansweredInARow += 1;
    this.owing = { earlier: this.unansweredInARow - 1, failure, why: "no_answer" };
  }

  /** The last of `inARow` replies that could not be used ended what asked for it. The first of a run is asked again at once, so it owes nothing. */
  unusable(inARow: number): void {
    if (inARow > 1) this.owing = { earlier: inARow - 2, failure: UNUSABLE, why: "unusable" };
  }

  /** A reply came: the next failure waits from the start of the schedule. */
  replied(): void {
    this.unansweredInARow = 0;
    this.owing = undefined;
  }

  /** A wait for the model was taken: none is owed. */
  waited(): void {
    this.owing = undefined;
  }

  /** A wait that was cut short: it is owed as it was. */
  owe(wait: NonNullable<ReturnType<AutomationStudioLlmRunAsks["owed"]>>): void {
    this.owing = wait;
  }

  /** The wait owed for the last ask that failed, as how many came before it in a row (`./schedule.ts`), and what it failed on; nothing where it was taken. */
  owed(): Owed | undefined {
    return this.owing;
  }
}
