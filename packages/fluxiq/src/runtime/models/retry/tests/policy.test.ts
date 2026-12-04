// What the retry policy decides, and what it refuses to decide.
//
// The decision is pure, so these are the bounds themselves: a temporary fault is
// asked again after a wait that grows, a deterministic refusal never is, a provider's
// own longer `Retry-After` is honoured in full up to the longest wait and waits for
// the person past it, and no count of attempts and no clock stops a temporary
// fault's retries (t1131): only an answer, a refusal, the caller's stop or a caller
// that allowed fewer attempts.

import { describe, expect, it } from "vitest";
import { runWithAutomationStudioRunOverrides } from "../../../run-overrides/index.ts";
import { AutomationStudioLlmProviderError } from "../../failures/index.ts";
import { automationStudioLlmProviderRetryDecision } from "../decision.ts";
import { automationStudioLlmProviderRetryHintMs } from "../hint.ts";
import { AUTOMATION_STUDIO_LLM_PROVIDER_RETRY_LIMITS } from "../limits.ts";

const LIMITS = AUTOMATION_STUDIO_LLM_PROVIDER_RETRY_LIMITS;

function decide(input: Partial<Parameters<typeof automationStudioLlmProviderRetryDecision>[0]>) {
  return automationStudioLlmProviderRetryDecision({
    retryable: true,
    cancelled: false,
    attempt: 1,
    ...input
  });
}

describe("whether the provider is asked again", () => {
  it("asks again for a fault the adapter called temporary, and waits the backoff", () => {
    expect(decide({ attempt: 1 })).toEqual({ retry: true, waitMs: LIMITS.baseWaitMs, waitSource: "backoff" });
    expect(decide({ attempt: 2 })).toEqual({ retry: true, waitMs: LIMITS.baseWaitMs * 2, waitSource: "backoff" });
  });

  it("never asks again for a deterministic refusal, whatever else is available", () => {
    // A 400 the provider explained, an authentication failure, a malformed
    // request of our own making. The adapter's flag is the discriminator and
    // this function derives nothing of its own from the status.
    expect(decide({ retryable: false, attempt: 1 })).toEqual({ retry: false, stop: "not_retryable" });
  });

  it("never asks again for Core's own deadline, because the loop above already does", () => {
    // `llm.provider_timeout` is `retryable: true` and is still not asked again
    // here: the evidence loop re-asks a decision that ran past its deadline on
    // its next iteration, with the evidence advanced, and re-sending the
    // identical request inside the call duplicated that -- five provider requests
    // became eleven in `runtime/tests/deepseek-recovery-requests.test.ts`.
    expect(decide({ retryable: true, code: "llm.provider_timeout" })).toEqual({ retry: false, stop: "not_retryable" });
    // Every other temporary fault is: for those, something answered.
    expect(decide({ retryable: true, code: "llm.provider_rate_limited" })).toMatchObject({ retry: true });
    expect(decide({ retryable: true, code: "llm.provider_http_error" })).toMatchObject({ retry: true });
    expect(decide({ retryable: true, code: "llm.provider_network_error" })).toMatchObject({ retry: true });
  });

  it("stops on cancellation before it looks at the fault at all", () => {
    // A parent signal that timed out surfaces as `llm.provider_timeout`, which
    // the adapter calls temporary. Retrying it would spend another deadline
    // against a clock that has already run out.
    expect(decide({ cancelled: true, retryable: true })).toEqual({ retry: false, stop: "cancelled" });
  });

  it("keeps asking past the old three attempts, each wait twice the last up to the longest, however long it has gone on", () => {
    // No count of attempts and no wall clock ends a temporary fault (t1131).
    const waits = [1, 2, 3, 4, 5, 6, 7, 8, 50, 5_000].map((attempt) => decide({ attempt }));
    expect(waits.map((each) => each.retry && each.waitMs)).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000, 60_000, 60_000]);
  });

  it("takes a run's own first and longest wait, as every wait for a failing model does", () => {
    const waits = runWithAutomationStudioRunOverrides({ deadlines: { modelSilence: { baseMs: 2_000, capMs: 9_000 } } }, () => [1, 2, 3, 4, 5].map((attempt) => decide({ attempt })));
    expect(waits.map((each) => each.retry && each.waitMs)).toEqual([2_000, 4_000, 8_000, 9_000, 9_000]);
  });

  it("stops at the attempts a caller allowed, when it allowed fewer", () => {
    expect(decide({ attempt: 1, maxAttempts: 1 })).toEqual({ retry: false, stop: "attempts_allowed" });
    expect(decide({ attempt: 2, maxAttempts: 3 })).toMatchObject({ retry: true });
    expect(decide({ attempt: 3, maxAttempts: 3 })).toEqual({ retry: false, stop: "attempts_allowed" });
  });

  it("honours a longer wait the provider asked for, in full", () => {
    expect(decide({ hintedWaitMs: 2_500 })).toEqual({ retry: true, waitMs: 2_500, waitSource: "provider_hint" });
    expect(decide({ hintedWaitMs: LIMITS.longestWaitMs })).toEqual({ retry: true, waitMs: LIMITS.longestWaitMs, waitSource: "provider_hint" });
    // A hint shorter than the schedule does not shorten it.
    expect(decide({ attempt: 2, hintedWaitMs: 10 })).toEqual({ retry: true, waitMs: LIMITS.baseWaitMs * 2, waitSource: "backoff" });
  });
});

describe("what no sleep gets past", () => {
  it("t1131 finding 14: a wait longer than the longest there is is never slept on, however few attempts the caller allowed", () => {
    expect(decide({ hintedWaitMs: LIMITS.longestWaitMs + 1 })).toEqual({ retry: false, stop: "asked_to_wait", waitMs: LIMITS.longestWaitMs + 1 });
    expect(decide({ hintedWaitMs: 31_536_000_000, maxAttempts: 1 })).toEqual({ retry: false, stop: "asked_to_wait", waitMs: 31_536_000_000 });
    // A run that set itself a longer longest wait sleeps that long, as it said it would.
    expect(runWithAutomationStudioRunOverrides({ deadlines: { modelSilence: { baseMs: 1_000, capMs: 600_000 } } }, () => decide({ hintedWaitMs: 300_000 }))).toMatchObject({ retry: true, waitMs: 300_000 });
  });

  it("t1131 finding 12: the identical throw waits for a person at its threshold and never before", () => {
    expect(decide({ identicalThrows: LIMITS.identicalThrows - 1 })).toMatchObject({ retry: true });
    expect(decide({ identicalThrows: LIMITS.identicalThrows })).toEqual({ retry: false, stop: "same_throw" });
  });
});

describe("the wait a provider asked for", () => {
  it("reads Retry-After as seconds, as milliseconds, and as an instant", () => {
    expect(automationStudioLlmProviderRetryHintMs({ retryAfter: "2" }, 0)).toBe(2_000);
    expect(automationStudioLlmProviderRetryHintMs({ retryAfter: 1.5 }, 0)).toBe(1_500);
    expect(automationStudioLlmProviderRetryHintMs({ retryAfterMs: 400 }, 0)).toBe(400);
    expect(automationStudioLlmProviderRetryHintMs({ retryAfter: new Date(5_000).toUTCString() }, 1_000)).toBe(4_000);
  });

  it("reads it out of a headers bag, whether the bag answers get or by key", () => {
    expect(automationStudioLlmProviderRetryHintMs({ headers: new Headers({ "retry-after": "3" }) }, 0)).toBe(3_000);
    expect(automationStudioLlmProviderRetryHintMs({ response: { headers: { "retry-after": "4" } } }, 0)).toBe(4_000);
    // Core's own adapters state it on the failure they throw.
    expect(automationStudioLlmProviderRetryHintMs(new AutomationStudioLlmProviderError("llm.provider_rate_limited", "busy", true, 429, undefined, undefined, undefined, undefined, undefined, undefined, 7_000), 0)).toBe(7_000);
    // Where a refusal record carries the field, it is read there too.
    expect(automationStudioLlmProviderRetryHintMs({ refusal: { status: 429, retryAfterMs: 1_200 } }, 0)).toBe(1_200);
  });

  it("answers nothing for a failure that asked for nothing, so the schedule decides", () => {
    expect(automationStudioLlmProviderRetryHintMs({ status: 429 }, 0)).toBeUndefined();
    expect(automationStudioLlmProviderRetryHintMs({ retryAfter: "soon" }, 0)).toBeUndefined();
    expect(automationStudioLlmProviderRetryHintMs({ retryAfter: -5 }, 0)).toBeUndefined();
    expect(automationStudioLlmProviderRetryHintMs(undefined, 0)).toBeUndefined();
  });
});
