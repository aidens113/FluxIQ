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
// **What a retry costs the run.** Every attempt that was sent and may have been
// billed is charged as it fails, and the next one is admitted by the purse before
// it is waited for (`again`, which the harness supplies). Until t1131 the call was
// held once and charged once, after its last attempt, and one that had reported
// nothing was charged nothing: a stream that kept dropping after it started was
// paid for without end inside one call, and the purse, which is what ends a run,
// never moved. An attempt the provider refused before generating, and one that was
// never sent, cost nothing, so they keep the hold they have and charge nothing
// (`../failures/charge.ts`). When the purse will not pay for another, the call ends
// on its refusal, the provider's own fault beside it.
//
// **One schedule for the run, not one for each call (t1131 finding 5).** A call that
// ends unanswered leaves its wait owed (`./asks.ts`), and the run's next call,
// whichever decision, check or round makes it, takes it before it sends anything.
// The waits go on from the run's failures in a row, so a fresh call does not start
// them over. Until then a check's failed ask was followed by the next decision's at
// once, and a new call waited from a second again.
//
// **Three faults end the asking without ending anything else.** Each waits for the
// person, under a code of its own, and a resume asks again (`./decision.ts`): a
// provider that said to come back later than Core ever sleeps, the identical
// throw several times in a row with nothing to show it was sent, and asks of one
// kind that keep running out of time with no sign of a reply. An attempt that
// got an answer of any other kind starts the count over.
//
// **What the clock bounds (t1131 finding 5).** How long the provider may be silent,
// not how long it may take: the clock starts over at each sign of the reply
// (`../contracts/provider.ts`, `progress`), so a reply that keeps arriving is read
// to its end. It used to bound the whole call, and a reply that took longer could
// never be had: it was cut off, paid for and asked for again. A provider that gives
// no sign is still bounded as a whole, and the run counts how often in a row that
// ran out (`./timeouts-in-a-row.ts`).
import { AutomationStudioLlmProviderError, automationStudioLlmProviderErrorAccountedFor, automationStudioLlmProviderFailureKind, automationStudioLlmProviderPaidUsage, automationStudioLlmSignalTimedOut, normalizedAutomationStudioLlmProviderFailure, type AutomationStudioLlmProviderFailureProvenance } from "../failures/index.ts";
import type { AutomationStudioLlmUsageSummary, ModelProvider, ModelRequest } from "../contracts/index.ts";
import type { AutomationStudioLlmProviderRetryAccount, AutomationStudioLlmProviderRetryAttempt, AutomationStudioLlmProviderRetryStop } from "./account.ts";
import { automationStudioLlmProviderRetryDecision } from "./decision.ts";
import { AutomationStudioLlmProviderEndpointLoad, automationStudioLlmProviderEndpointLoad } from "./endpoint-load.ts";
import { automationStudioLlmProviderRetryHintMs } from "./hint.ts";
import { AUTOMATION_STUDIO_LLM_PROVIDER_RETRY_LIMITS } from "./limits.ts";
import { AutomationStudioLlmModelPacing } from "./pacing.ts";
import { automationStudioLlmModelWaitMs } from "./schedule.ts";
import type { AutomationStudioLlmTimeoutsInARow } from "./timeouts-in-a-row.ts";
import { automationStudioLlmModelWait } from "./wait.ts";
import { automationStudioProviderSilenceClock } from "../silence/index.ts";

export type AutomationStudioLlmProviderCallOutcome = {
  /** Every attempt this call made, and why it stopped. Always present, answered or not. */
  retry: AutomationStudioLlmProviderRetryAccount;
} & (
  | { ok: true; result: unknown }
  | {
    ok: false;
    failure: ProviderFailure;
    /** True when `again` was told of this failure, and so has charged it: it is not charged a second time. */
    charged: boolean;
    /** True when `again` would not admit another attempt; the caller, which refused it, knows why. */
    refused: boolean;
  }
);

type ProviderFailure = ReturnType<typeof normalizedAutomationStudioLlmProviderFailure>;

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
  /** Handed each wait to take (`take`) so it can be said to the person while it stands, with what was thrown where nobody named it (`thrown`, its message unscreened). Absent, it is only taken. */
  onWait?: (wait: { waitMs: number; code: string; why?: "no_answer" | "unusable"; thrown?: ProviderFailure["thrown"] }, take: () => Promise<void>) => Promise<void>;
  /** Told as each attempt is about to be sent, once its provider is ready for it. */
  asking?: () => void;
  /** Told each sign that a reply is on its way, as the provider gives it. */
  progress?: (() => void) | undefined;
  /** Where the run counts the asks of this kind that ran out of time with no sign of a reply. Absent, they are not counted. */
  timeouts?: AutomationStudioLlmTimeoutsInARow | undefined;
  /** Told a failed attempt that is to be asked again, before its wait: charges it, and answers whether another may be sent. Absent, another always may. */
  again?: (failure: ProviderFailure) => boolean;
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
  const maxAttempts = input.maxAttempts;
  const attempts: AutomationStudioLlmProviderRetryAttempt[] = [];
  let waitedMs = 0;
  let addedMs = 0;
  let sameThrow: { signature: string; inARow: number } | undefined;
  const account = (stop: AutomationStudioLlmProviderRetryStop): AutomationStudioLlmProviderRetryAccount => ({
    attempts: Object.freeze([...attempts]),
    retries: Math.max(0, attempts.length - (stop === "answered" ? 0 : 1)),
    waitedMs,
    addedMs,
    stop
  });
  // The last of them was ended by its caller's own deadline, which is not this call's to answer for: said here instead, with nothing sent.
  if (input.timeouts && input.timeouts.count() >= AUTOMATION_STUDIO_LLM_PROVIDER_RETRY_LIMITS.timeoutsInARow) {
    input.timeouts.over();
    const unsent = normalizedAutomationStudioLlmProviderFailure(new AutomationStudioLlmProviderError("llm.provider_timeout", "Provider request ended.", true, undefined, { providerInvocation: "not_attempted", providerResponse: "not_received" }));
    return { ok: false, failure: timedOutTheSame(unsent), charged: false, refused: false, retry: account("same_timeout") };
  }
  const asks = AutomationStudioLlmModelPacing.current()?.asks;
  // What the run's last ask left owed (header). An ask that failed before this call is none of its attempts, so the wait is not in its account.
  const owed = asks?.owed();
  if (owed) {
    asks?.waited();
    const waitMs = automationStudioLlmModelWaitMs(owed.earlier, shared() ? random() : undefined);
    const take = async (): Promise<void> => await wait(waitMs, input.signal);
    await (input.onWait ? input.onWait({ waitMs, why: owed.why, ...owed.failure }, take) : take());
    // Its caller's signal ended the wait: nothing was asked, so nothing is counted and the wait is still owed.
    if (input.signal?.aborted === true) {
      asks?.owe(owed);
      const unsent = normalizedAutomationStudioLlmProviderFailure(providerAbortFailure(input.signal, { provenance: { providerInvocation: "not_attempted", providerResponse: "not_received" } }));
      return { ok: false, failure: unsent, charged: false, refused: false, retry: account("cancelled") };
    }
  }
  for (let attempt = 1; ; attempt += 1) {
    if (input.provider.whenReady) await input.provider.whenReady(input.request, input.signal ? { signal: input.signal } : {});
    input.asking?.();
    const attemptStartedAt = input.now();
    let heard = false;
    try {
      const result = await runProviderWithEnforcedDeadline(input.provider, input.request, input.signal, () => {
        heard = true;
        input.progress?.();
      });
      input.timeouts?.over();
      asks?.replied();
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
      // Counted only while nothing shows any of it was sent: a throw Core cannot name is not evidence that it was.
      const signature = failure.provenance.providerInvocation === "attempted" ? undefined : failure.thrown?.signature;
      sameThrow = signature === undefined ? undefined : { signature, inARow: sameThrow?.signature === signature ? sameThrow.inARow + 1 : 1 };
      // A provider that gave a sign and then fell silent is the service's silence, however often; a Stop is neither.
      const stopped = input.signal?.aborted === true && !automationStudioLlmSignalTimedOut(input.signal);
      // One its caller's signal had already ended was never asked: it says nothing of the service.
      const neverAsked = input.signal?.aborted === true && failure.provenance.providerInvocation === "not_attempted";
      const ranOut = failure.code === "llm.provider_timeout" && !heard && !stopped && !neverAsked;
      const timeouts = ranOut ? input.timeouts?.timedOut() : undefined;
      if (!ranOut && input.signal?.aborted !== true) input.timeouts?.over();
      if (!neverAsked && automationStudioLlmProviderFailureKind(failure) === "service") asks?.unanswered({ code: failure.code, ...(failure.thrown ? { thrown: failure.thrown } : {}) });
      else if (failure.provenance.providerResponse === "received" && failure.refusal === undefined) asks?.replied();
      const decision = automationStudioLlmProviderRetryDecision({
        retryable: failure.retryable,
        code: failure.code,
        cancelled: input.signal?.aborted === true,
        attempt,
        ...(asks ? { unansweredInARow: asks.unansweredInARow } : {}),
        ...(maxAttempts !== undefined ? { maxAttempts } : {}),
        ...(hintedWaitMs !== undefined ? { hintedWaitMs } : {}),
        ...(sameThrow ? { identicalThrows: sameThrow.inARow } : {}),
        ...(timeouts !== undefined ? { timeoutsInARow: timeouts } : {}),
        // Spread only when other calls share the endpoint; alone, the schedule's wait exactly (`./limits.ts`).
        ...(shared() ? { jitter: random() } : {})
      });
      if (!decision.retry) {
        attempts.push(failedAttempt({ attempt, failure, elapsedMs, waitMs: 0 }));
        const ended = decision.stop === "asked_to_wait" ? askedToWait(failure, input.now() + decision.waitMs)
          : decision.stop === "same_throw" ? threwTheSame(failure)
            : decision.stop === "same_timeout" ? timedOutTheSame(failure)
              : failure;
        if (decision.stop === "same_timeout") input.timeouts?.over();
        return { ok: false, failure: ended, charged: false, refused: false, retry: account(decision.stop) };
      }
      const admitted = input.again?.(failure) ?? true;
      if (!admitted) {
        attempts.push(failedAttempt({ attempt, failure, elapsedMs, waitMs: 0 }));
        return { ok: false, failure, charged: true, refused: true, retry: account("budget") };
      }
      attempts.push(failedAttempt({ attempt, failure, elapsedMs, waitMs: decision.waitMs, waitSource: decision.waitSource }));
      waitedMs += decision.waitMs;
      addedMs += decision.waitMs;
      const owing = asks?.owed();
      asks?.waited();
      const take = async (): Promise<void> => await wait(decision.waitMs, input.signal);
      await (input.onWait ? input.onWait({ waitMs: decision.waitMs, code: failure.code, ...(failure.thrown ? { thrown: failure.thrown } : {}) }, take) : take());
      // The signal may have been aborted while the loop was waiting. Reported as
      // the fault that was actually met, with the cancellation as the reason no
      // further attempt was made: the alternative sends a request Core already
      // knows is unauthorized, to report `llm.provider_aborted` in place of the
      // provider's own answer.
      if (input.signal?.aborted === true) {
        if (owing) asks?.owe(owing);
        return { ok: false, failure, charged: input.again !== undefined, refused: false, retry: account("cancelled") };
      }
    }
  }
}

/**
 * The provider's answer as the wait it asks for: the run waits for the person,
 * who is told when it said to come back (`comeBackAtMs`, on the refusal record,
 * which travels with the failure wherever it is kept).
 */
function askedToWait(failure: ProviderFailure, comeBackAtMs: number): ProviderFailure {
  const code = "llm.provider_asked_to_wait";
  const status = failure.refusal?.status ?? failure.status ?? RATE_LIMITED_STATUS;
  const refusal = failure.refusal ?? { status, contentType: null, bodyBytes: null, error: null, withheld: [], request: null };
  return { ...failure, code, message: "The LLM provider said to come back later than Core waits between asks.", retryable: false, refusal: { ...refusal, comeBackAtMs: Math.round(comeBackAtMs) } };
}

/** What an answer that only asked to be left alone is, where its status was not kept. */
const RATE_LIMITED_STATUS = 429;

/** The identical throw again, as the fault of this side it is. It keeps its own account of what was thrown. */
function threwTheSame(failure: ProviderFailure): ProviderFailure {
  return { ...failure, code: "llm.provider_threw_the_same", message: "The model call threw the same thing several times in a row.", retryable: false };
}

/** Out of time again with no sign of a reply: no ask made the same way gets one. Charged as each of them was. */
function timedOutTheSame(failure: ProviderFailure): ProviderFailure {
  return { ...failure, code: "llm.provider_timed_out_the_same", message: "The model call ran out of time several times in a row, with no sign of a reply.", retryable: false };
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
    ...(input.waitSource !== undefined && input.waitMs > 0 ? { waitSource: input.waitSource } : {}),
    ...(input.failure.paid ? { usage: input.failure.paid } : {})
  };
}

function elapsedSince(from: number, now: () => number): number {
  return Math.max(0, Math.round(now() - from));
}

/**
 * One attempt, under its own clock (header): how long it may be silent, started
 * over at each sign of the reply; the whole of it for a provider that gives none.
 *
 * The clock aborts as a timeout rather than as a bare abort, because a provider
 * holding an authorization reads the difference -- a call that ran out of time is
 * a spent call, and a cancellation ends the authorization with it.
 *
 * An attempt ended here was sent, so what it cost is the adapter's to say: the
 * adapter that hears the signal is given one turn to fail with what it had
 * measured, or to answer, before the attempt ends without it. One that does not
 * hear it is not waited for.
 */
async function runProviderWithEnforcedDeadline<Request extends ModelRequest>(provider: ModelProvider<Request>, request: Request, parentSignal: AbortSignal | undefined, heard: () => void): Promise<unknown> {
  const controller = new AbortController();
  const parentAbort = () => controller.abort(parentSignal?.reason);
  if (parentSignal?.aborted) parentAbort();
  else parentSignal?.addEventListener("abort", parentAbort, { once: true });
  const clock = automationStudioProviderSilenceClock(request.timeoutMs, () => controller.abort(new DOMException("LLM provider call reached its deadline.", "TimeoutError")));
  const progress = (): void => {
    // A late piece of an attempt that has ended is no sign of anything.
    if (controller.signal.aborted) return;
    clock.heard();
    heard();
  };
  try {
    // Never sent: the caller's signal had ended before this attempt could begin.
    if (controller.signal.aborted) throw providerAbortFailure(parentSignal, { provenance: { providerInvocation: "not_attempted", providerResponse: "not_received" } });
    // Listened for before the provider is asked: a Stop that lands while it starts (heard in the same turn) still ends the call.
    const ended = new Promise<typeof ENDED>((resolve) => controller.signal.addEventListener("abort", () => resolve(ENDED), { once: true }));
    const task = provider.runTask(request, { signal: controller.signal, progress });
    let outcome: unknown;
    try {
      outcome = await Promise.race([task, ended]);
    } catch (error) {
      // A throw nobody named, once the signal has ended the call, is the signal's: the adapter's own typed failure stands.
      if (!controller.signal.aborted || error instanceof AutomationStudioLlmProviderError) throw error;
      throw providerAbortFailure(parentSignal);
    }
    if (outcome !== ENDED) return outcome;
    throw providerAbortFailure(parentSignal, await measuredByAdapter(task));
  } finally {
    clock.stop();
    parentSignal?.removeEventListener("abort", parentAbort);
  }
}

const ENDED = Symbol("ended");

/** What the ended attempt's adapter says of it, given one turn of the event loop to say it. */
async function measuredByAdapter(task: Promise<unknown>): Promise<{ paid?: AutomationStudioLlmUsageSummary | undefined; provenance?: AutomationStudioLlmProviderFailureProvenance | undefined }> {
  const said = task.then((answered) => ({ answered }), (failed: unknown) => ({ failed }));
  const heard = await Promise.race([said, new Promise<undefined>((resolve) => { oneTurn(() => resolve(undefined)); })]);
  if (heard === undefined) return {};
  if ("answered" in heard) return { paid: automationStudioLlmProviderPaidUsage((heard.answered as { usage?: unknown } | null | undefined)?.usage) };
  return heard.failed instanceof AutomationStudioLlmProviderError ? { paid: heard.failed.paid ?? heard.failed.reply?.usage, provenance: heard.failed.provenance } : {};
}

/** Kept as it is at load, so one turn is a real one whatever clock is in force. */
const oneTurn = setImmediate;

function providerAbortFailure(parentSignal: AbortSignal | undefined, known: Parameters<typeof automationStudioLlmProviderErrorAccountedFor>[1] = {}): AutomationStudioLlmProviderError {
  const timedOut = !parentSignal?.aborted || automationStudioLlmSignalTimedOut(parentSignal);
  return automationStudioLlmProviderErrorAccountedFor(new AutomationStudioLlmProviderError(timedOut ? "llm.provider_timeout" : "llm.provider_aborted", "Provider request ended.", timedOut), known);
}
