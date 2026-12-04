// How a failing model is waited for, whichever call met the failure: the one
// schedule of waits Core keeps (`./schedule.ts`).
//
// **No count of attempts and no clock gives up (t1131).** A fault that may pass
// -- a 429, a 5xx, a timeout, a dropped connection, a throw nobody named -- is
// asked again until the provider answers, the caller's signal stops it (a
// person's Stop, the run cancelled, Core closing), or the provider answers with
// something that is not temporary (a refused credential, an empty balance: the
// budget gone). "A build never gives up on a recoverable failure" and "a task
// ends only with its final result or with its budget gone" (user, 2026-10-07 and
// 2026-11-03).
//
// **And nothing hammers.** Asking for ever after a short fixed wait is a tight
// loop by another name: a scripted model that only threw was asked over 900
// times in minutes (t1136). So the waits double from `baseWaitMs` up to
// `longestWaitMs`, and an answer puts them back to the start. A wait never stops
// anything; it paces the next ask.
//
// **And nothing pays without end.** Every attempt that was sent and may have been
// billed is charged before the next one is admitted (`call.ts`), so the purse ends
// a call that keeps paying; an attempt the provider refused costs nothing.
//
// **Three things are not waited out on a timer.** A provider that says to come back
// later than `longestWaitMs`, a call that throws the same thing `identicalThrows`
// times in a row with nothing to show it was sent, and asks of one kind that run
// out of time `timeoutsInARow` times in a row with no sign of a reply: each waits
// for the person, who is told why, and a resume asks again (`decision.ts`).
export const AUTOMATION_STUDIO_LLM_PROVIDER_RETRY_LIMITS = Object.freeze({
  /** The wait after the first failure in a row: what a rate limit or a blip usually needs. It doubles with each one after. */
  baseWaitMs: 1_000,
  /**
   * The most one wait may be. A wait, never an ending: at this length the
   * provider is polled gently for as long as it takes. A provider that itself
   * asks for longer (`Retry-After`) is not slept on: the run waits for the person.
   */
  longestWaitMs: 60_000,
  /**
   * How many times in a row a call may throw the identical thing (its class, its
   * message and the line it was thrown from), with nothing to show it was sent,
   * before it is a fault of this side rather than of the service, and waits for
   * the person with its cause. It ends no task: a resume asks again.
   */
  identicalThrows: 5,
  /**
   * How many times in a row one run's asks of one kind may run out of time with
   * no sign that a reply was on its way (a provider that gives none), before they
   * wait for the person: the reply takes longer than it is given, and each ask is
   * paid for. It ends no task: a resume asks again (`./timeouts-in-a-row.ts`).
   */
  timeoutsInARow: 5,
  /**
   * How far a wait is spread when other calls share the endpoint (t534): up to
   * this fraction of it, added while the result stays within `longestWaitMs` and
   * taken off once it would not. One loop against one endpoint has no herd to
   * spread and waits the schedule exactly. Concurrent builders do: two loops that
   * met one rate limit together would otherwise ask again together and meet it
   * again.
   */
  jitterRatio: 0.5
});
