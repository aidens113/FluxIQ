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
// A retry never buys another call against the run's token budget or its cost
// ceiling: one question asked of the model is one call, and the attempts are how
// many times Core had to ask it before the provider answered. `call.ts` says why
// at the reservation.
export const AUTOMATION_STUDIO_LLM_PROVIDER_RETRY_LIMITS = Object.freeze({
  /** The wait after the first failure in a row: what a rate limit or a blip usually needs. It doubles with each one after. */
  baseWaitMs: 1_000,
  /**
   * The most one wait of Core's own may be. A wait, never an ending: at this
   * length the provider is polled gently for as long as it takes. A provider that
   * itself asks for longer (`Retry-After`) is waited for in full.
   */
  longestWaitMs: 60_000,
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
