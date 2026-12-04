// Whether to ask the provider again, and how long to wait first.
//
// **The adapter's own verdict is the discriminator, and nothing here re-derives
// it.** `deepseek/provider.ts` already decides: 429 is temporary, 5xx is
// temporary, a request timeout and a network boundary failure are temporary,
// 401 and 403 are not, a 4xx the provider explained is not, and a refusal made
// before the request left the process is not. That table was correct and unread
// for as long as it existed; duplicating it here would make two answers to one
// question and guarantee they drift. What this function adds is how
// long to wait before the next attempt (`limits.ts`: no count or clock gives up),
// one named exception, `NEVER_ASKED_AGAIN`, which is a statement about who re-asks
// rather than about whether the fault was temporary, and the three faults no sleep
// gets past and a person is waited for instead: a provider that says to come back
// later than the longest wait (`Retry-After`), the identical throw several
// times in a row with nothing to show it was sent, and asks of one kind that keep
// running out of time with no sign of a reply (`./timeouts-in-a-row.ts`).
//
// The order of the checks is deliberate. Cancellation comes before
// retryability, because a run whose deadline has passed must stop even though
// the fault it just met was temporary: the harness reports a parent timeout as
// `llm.provider_timeout`, which is `retryable: true` and would otherwise earn
// another 25 seconds against a clock that has already run out.
import type { AutomationStudioLlmProviderRetryStop } from "./account.ts";
import { AUTOMATION_STUDIO_LLM_PROVIDER_RETRY_LIMITS } from "./limits.ts";
import { automationStudioLlmModelLongestWaitMs, automationStudioLlmModelWaitMs } from "./schedule.ts";

/**
 * The one temporary fault this policy deliberately does not ask again, and why.
 *
 * `llm.provider_timeout` is **Core's own clock elapsing** -- the service silent
 * for that long, or, where the provider gives no sign of its progress, the whole
 * call (`./call.ts`) -- not the provider refusing anything, and three things
 * follow. The request may still be in flight
 * -- its provenance is `providerInvocation: "unknown"` -- so a re-send is a
 * second paid request for a question whose first answer is not known to have
 * failed. It is the most expensive fault to repeat: another whole clock
 * while a person waits. And **the loop above already re-asks
 * it**: `../evidence-loop.ts` treats a decision that ran past its clock as a
 * decision to make again on the next iteration, with the evidence advanced --
 * which is better than re-sending the identical request, and is already counted
 * and recorded as a step.
 *
 * Measured rather than assumed. Retrying it inside the call made
 * `runtime/tests/deepseek-bootstrap/tests/exploration.test.ts`'s "asks again after a
 * decision that runs past its deadline" fail, and turned five provider requests
 * into eleven in `deepseek-recovery-requests.test.ts`: the inner retry was
 * duplicating the outer one and spending the person's wall clock on it.
 *
 * Every other fault the adapter calls temporary is asked again -- a 429, a 5xx, a
 * dropped connection -- because for those something already answered, and what it
 * answered was "not this time".
 */
const NEVER_ASKED_AGAIN: ReadonlySet<string> = new Set(["llm.provider_timeout"]);

export type AutomationStudioLlmProviderRetryDecision =
  | { retry: true; waitMs: number; waitSource: "backoff" | "provider_hint" }
  | { retry: false; stop: "asked_to_wait"; waitMs: number }
  | { retry: false; stop: Exclude<AutomationStudioLlmProviderRetryStop, "asked_to_wait"> };

export function automationStudioLlmProviderRetryDecision(input: {
  /** The adapter's verdict on the fault that just happened. Trusted, never re-derived. */
  retryable: boolean;
  /** The fault's own code, for the one documented exception to that verdict (`NEVER_ASKED_AGAIN`). */
  code?: string;
  /** Whether the caller's own signal has been aborted -- the run's deadline, or a person cancelling. */
  cancelled: boolean;
  /** Which attempt just failed, counting the first as 1. */
  attempt: number;
  /** How many of the run's asks in a row, this one included, got no reply (`./asks.ts`): its wait goes on from theirs. Absent, this call's attempts alone. */
  unansweredInARow?: number;
  /** How many attempts the caller allows this call; absent, it retries until answered, stopped or refused. */
  maxAttempts?: number;
  /** The wait the provider itself asked for, already read from its answer (`hint.ts`). */
  hintedWaitMs?: number;
  /** How many times in a row, this one included, the call has thrown the identical thing with nothing to show it was sent (`call.ts`). */
  identicalThrows?: number;
  /** How many of the run's asks of this kind in a row, this one included, ran out of time with no sign of a reply (`./timeouts-in-a-row.ts`). */
  timeoutsInARow?: number;
  /**
   * A uniform draw in [0, 1] that spreads the backoff when other calls share
   * the endpoint (`limits.ts`, `jitterRatio`). Absent, the backoff is the
   * schedule's exactly.
   */
  jitter?: number;
}): AutomationStudioLlmProviderRetryDecision {
  if (input.cancelled) return { retry: false, stop: "cancelled" };
  if ((input.timeoutsInARow ?? 0) >= AUTOMATION_STUDIO_LLM_PROVIDER_RETRY_LIMITS.timeoutsInARow) return { retry: false, stop: "same_timeout" };
  if (!input.retryable || (input.code !== undefined && NEVER_ASKED_AGAIN.has(input.code))) return { retry: false, stop: "not_retryable" };
  if ((input.identicalThrows ?? 0) >= AUTOMATION_STUDIO_LLM_PROVIDER_RETRY_LIMITS.identicalThrows) return { retry: false, stop: "same_throw" };
  const hintedWaitMs = positive(input.hintedWaitMs);
  // Before the caller's own count: however few attempts it allowed, whoever asks next must not sleep on this either.
  if (hintedWaitMs > automationStudioLlmModelLongestWaitMs()) return { retry: false, stop: "asked_to_wait", waitMs: hintedWaitMs };
  if (input.maxAttempts !== undefined && input.attempt >= Math.max(1, Math.trunc(input.maxAttempts))) return { retry: false, stop: "attempts_allowed" };
  const backoffMs = automationStudioLlmModelWaitMs(Math.max(input.attempt, input.unansweredInARow ?? 0) - 1, input.jitter);
  // A hint longer than the schedule is the provider knowing something Core does
  // not, so it is honoured in full: asking sooner is what it asked not to be done,
  // and a Stop ends the wait at once. A shorter one knows nothing the schedule does
  // not, so the schedule still holds the floor.
  return { retry: true, waitMs: Math.max(backoffMs, hintedWaitMs), waitSource: hintedWaitMs > backoffMs ? "provider_hint" : "backoff" };
}

function positive(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}
