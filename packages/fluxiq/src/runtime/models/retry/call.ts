// One provider call, retried while the fault is temporary, until it is answered,
// stopped or refused (`./limits.ts`).
//
// **This is the seam every provider call already passes through.** Core sends a
// request to a model in exactly one place -- the harness -- and the other
// `runTask` caller in the repository is a decorator the harness wraps
// (`service/runtime-adaptation/repair-authority.ts`), so a
// retry here is inherited by the diagnosis, the patch, the Flow build, every
// exploration decision and every result verification, including ones written
// later. Nothing opts in and nothing can decline it.
//
// **What it was before.** The DeepSeek adapter classified a 429, a 5xx, a
// request timeout and a network failure as temporary, correctly, and the single
// consumer of that verdict wrote it into a diagnostic's metadata and returned
// `ok: false`. A grep for `backoff`, `sleep` or `delay` over the whole LLM tree
// returned nothing. A rate limit therefore ended a Flow build outright, having
// been correctly identified as something that would pass.
//
// **What a retry costs the run, and what it does not.** The reservation is made
// once, by the harness, before this function is entered, and the attempts happen
// inside it. That is deliberate on three counts. A refused attempt returns no
// usage, so charging the reservation again would invent spend the provider never
// billed. The call backstop counts questions asked of the model, and the
// attempts here re-send one question under one idempotency key. And reserving
// per attempt would refuse the second one as `llm_budget.duplicate_request`,
// making the newest error in the diagnostics a budget refusal -- so a provider
// fault would be recorded as the run running out of money, which is the exact
// misreading that cost a day on `run-muhs8hx3-6fd929e6`.
import { AutomationStudioLlmProviderError, automationStudioLlmSignalTimedOut, normalizedAutomationStudioLlmProviderFailure } from "../failures/index.ts";
import type { ModelProvider, ModelRequest } from "../contracts/index.ts";
import type { AutomationStudioLlmProviderRetryAccount, AutomationStudioLlmProviderRetryAttempt, AutomationStudioLlmProviderRetryStop } from "./account.ts";
import { automationStudioLlmProviderRetryDecision } from "./decision.ts";
import { AutomationStudioLlmProviderEndpointLoad, automationStudioLlmProviderEndpointLoad } from "./endpoint-load.ts";
import { automationStudioLlmProviderRetryHintMs } from "./hint.ts";
import { automationStudioLlmModelWait } from "./wait.ts";

export type AutomationStudioLlmProviderCallOutcome = {
  /** Every attempt this call made, and why it stopped. Always present, answered or not. */
  retry: AutomationStudioLlmProviderRetryAccount;
} & (
  | { ok: true; result: unknown }
  | { ok: false; failure: ReturnType<typeof normalizedAutomationStudioLlmProviderFailure> }
);

type AutomationStudioLlmProviderCallInput<Request extends ModelRequest> = {
  provider: ModelProvider<Request>;
  request: Request;
  /** The caller's own deadline or cancellation. An aborted signal stops the loop whatever the fault said. */
  signal?: AbortSignal;
  now: () => number;
  /** How many attempts the caller allows; absent, Core sets no count (`./limits.ts`). `1` turns retrying off for this call. */
  maxAttempts?: number;
  /** How the loop waits. Absent, as the run around it waits (`./wait.ts`); a test passes one that spends no time. */
  wait?: (milliseconds: number, signal?: AbortSignal) => Promise<void>;
  /** Handed each wait to take (`take`) so it can be said to the person while it stands. Absent, it is only taken. */
  onWait?: (wait: { waitMs: number; code: string }, take: () => Promise<void>) => Promise<void>;
  /** Where calls in flight per endpoint are counted, so a backoff is spread only when the endpoint is shared (`./endpoint-load.ts`). Absent means Core's own. */
  endpoints?: AutomationStudioLlmProviderEndpointLoad;
  /** The draw a shared endpoint's backoff is spread by, in [0, 1). Absent means `Math.random`; a test passes a fixed one. */
  random?: () => number;
};

export async function automationStudioLlmProviderCall<Request extends ModelRequest>(input: AutomationStudioLlmProviderCallInput<Request>): Promise<AutomationStudioLlmProviderCallOutcome> {
  const endpoints = input.endpoints ?? automationStudioLlmProviderEndpointLoad;
  const endpoint = AutomationStudioLlmProviderEndpointLoad.key(input.provider.metadata ?? { provider: "" });
  const leave = endpoints.enter(endpoint);
  try {
    return await callWithRetries(input, () => endpoints.shared(endpoint));
  } finally {
    leave();
  }
}

/** The call's attempts; `shared` says, at each decision, whether another call is in flight against the same endpoint. */
async function callWithRetries<Request extends ModelRequest>(input: AutomationStudioLlmProviderCallInput<Request>, shared: () => boolean): Promise<AutomationStudioLlmProviderCallOutcome> {
  const random = input.random ?? Math.random;
  const wait = input.wait ?? automationStudioLlmModelWait;
  const maxAttempts = input.maxAttempts ?? Number.POSITIVE_INFINITY;
  const attempts: AutomationStudioLlmProviderRetryAttempt[] = [];
  let waitedMs = 0;
  let addedMs = 0;
  const account = (stop: AutomationStudioLlmProviderRetryStop): AutomationStudioLlmProviderRetryAccount => ({
    attempts: Object.freeze([...attempts]),
    retries: Math.max(0, attempts.length - (stop === "answered" ? 0 : 1)),
    waitedMs,
    addedMs,
    stop
  });
  for (let attempt = 1; ; attempt += 1) {
    if (input.provider.whenReady) await input.provider.whenReady(input.request, input.signal ? { signal: input.signal } : {});
    const attemptStartedAt = input.now();
    try {
      const result = await runProviderWithEnforcedDeadline(input.provider, input.request, input.signal);
      // A retried attempt's own duration is part of what retrying added, whether
      // it answered or not: it is time the call would not have spent had the
      // first attempt succeeded.
      if (attempt > 1) addedMs += elapsedSince(attemptStartedAt, input.now);
      return { ok: true, result, retry: account("answered") };
    } catch (error) {
      const failure = normalizedAutomationStudioLlmProviderFailure(error);
      const elapsedMs = elapsedSince(attemptStartedAt, input.now);
      if (attempt > 1) addedMs += elapsedMs;
      const hintedWaitMs = automationStudioLlmProviderRetryHintMs(error, input.now());
      const decision = automationStudioLlmProviderRetryDecision({
        retryable: failure.retryable,
        code: failure.code,
        cancelled: input.signal?.aborted === true,
        attempt,
        ...(Number.isFinite(maxAttempts) ? { maxAttempts } : {}),
        ...(hintedWaitMs !== undefined ? { hintedWaitMs } : {}),
        // Spread only when other calls share the endpoint; alone, the schedule's wait exactly (`./limits.ts`).
        ...(shared() ? { jitter: random() } : {})
      });
      if (!decision.retry) {
        attempts.push(failedAttempt({ attempt, failure, elapsedMs, waitMs: 0 }));
        return { ok: false, failure, retry: account(decision.stop) };
      }
      attempts.push(failedAttempt({ attempt, failure, elapsedMs, waitMs: decision.waitMs, waitSource: decision.waitSource }));
      waitedMs += decision.waitMs;
      addedMs += decision.waitMs;
      const take = async (): Promise<void> => await wait(decision.waitMs, input.signal);
      await (input.onWait ? input.onWait({ waitMs: decision.waitMs, code: failure.code }, take) : take());
      // The signal may have been aborted while the loop was waiting. Reported as
      // the fault that was actually met, with the cancellation as the reason no
      // further attempt was made: the alternative sends a request Core already
      // knows is unauthorized, to report `llm.provider_aborted` in place of the
      // provider's own answer.
      if (input.signal?.aborted === true) return { ok: false, failure, retry: account("cancelled") };
    }
  }
}

function failedAttempt(input: {
  attempt: number;
  failure: ReturnType<typeof normalizedAutomationStudioLlmProviderFailure>;
  elapsedMs: number;
  waitMs: number;
  waitSource?: "backoff" | "provider_hint";
}): AutomationStudioLlmProviderRetryAttempt {
  return {
    attempt: input.attempt,
    code: input.failure.code,
    ...(input.failure.status !== undefined ? { status: input.failure.status } : {}),
    retryable: input.failure.retryable,
    elapsedMs: input.elapsedMs,
    waitedMs: input.waitMs,
    ...(input.waitSource !== undefined && input.waitMs > 0 ? { waitSource: input.waitSource } : {})
  };
}

function elapsedSince(from: number, now: () => number): number {
  return Math.max(0, Math.round(now() - from));
}

/**
 * One attempt, under its own deadline.
 *
 * Moved here from the harness with its behaviour unchanged: the deadline aborts
 * as a timeout rather than as a bare abort, because a provider holding an
 * authorization reads the difference -- a call that ran out of time is a spent
 * call, and a cancellation ends the authorization with it.
 */
async function runProviderWithEnforcedDeadline<Request extends ModelRequest>(provider: ModelProvider<Request>, request: Request, parentSignal?: AbortSignal): Promise<unknown> {
  const controller = new AbortController();
  const parentAbort = () => controller.abort(parentSignal?.reason);
  if (parentSignal?.aborted) parentAbort();
  else parentSignal?.addEventListener("abort", parentAbort, { once: true });
  const timer = setTimeout(() => controller.abort(new DOMException("LLM provider call reached its deadline.", "TimeoutError")), request.timeoutMs);
  try {
    if (controller.signal.aborted) throw providerAbortFailure(parentSignal);
    return await Promise.race([
      provider.runTask(request, { signal: controller.signal }),
      new Promise<never>((_resolve, reject) => controller.signal.addEventListener("abort", () => reject(providerAbortFailure(parentSignal)), { once: true }))
    ]);
  } finally {
    clearTimeout(timer);
    parentSignal?.removeEventListener("abort", parentAbort);
  }
}

function providerAbortFailure(parentSignal?: AbortSignal): AutomationStudioLlmProviderError {
  const timedOut = !parentSignal?.aborted || automationStudioLlmSignalTimedOut(parentSignal);
  return new AutomationStudioLlmProviderError(timedOut ? "llm.provider_timeout" : "llm.provider_aborted", "Provider request ended.", timedOut);
}
