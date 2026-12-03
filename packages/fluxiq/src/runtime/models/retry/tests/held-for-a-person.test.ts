// What a call hands to a person instead of a timer (t1131 findings 12 and 14): a provider that says to come back later than
// Core ever sleeps, and the identical throw several times in a row with nothing to show it was sent.

import { describe, expect, it } from "vitest";
import { AutomationStudioLlmProviderError } from "../../failures/index.ts";
import type { ModelProvider, ModelRequest } from "../../contracts/index.ts";
import { automationStudioLlmProviderCall } from "../call.ts";
import { AUTOMATION_STUDIO_LLM_PROVIDER_RETRY_LIMITS } from "../limits.ts";

const SEVERAL = AUTOMATION_STUDIO_LLM_PROVIDER_RETRY_LIMITS.identicalThrows;
const ANSWER = { response: { kind: "diagnosis", summary: "The control moved." } };
const request: ModelRequest = { requestId: "request.held", idempotencyKey: "request.held", timeoutMs: 20_000 };

/** A call to a provider that does `steps` in turn, its waits counted and none slept. */
async function called(steps: readonly (() => unknown)[], options: { maxAttempts?: number; now?: number } = {}) {
  let asked = 0;
  const waits: number[] = [];
  const provider: ModelProvider = {
    metadata: { provider: "scripted", model: "scripted" },
    runTask: async () => {
      const step = steps[Math.min(asked, steps.length - 1)]!;
      asked += 1;
      return step();
    }
  };
  const outcome = await automationStudioLlmProviderCall({
    provider, request, now: () => options.now ?? 0, ...(options.maxAttempts ? { maxAttempts: options.maxAttempts } : {}),
    wait: async (ms) => { waits.push(ms); }
  });
  return { outcome, waits, asked: () => asked };
}

const broken = (): never => { throw new TypeError("this model is not a function"); };
const elsewhere = (): never => { throw new TypeError("this model is not a function"); };
const busy = (retryAfterMs: number) => (): never => { throw new AutomationStudioLlmProviderError("llm.provider_rate_limited", "busy", true, 429, undefined, undefined, undefined, undefined, undefined, undefined, retryAfterMs); };

describe("the identical throw, with nothing to show it was sent", () => {
  it("t1131 finding 12: is asked several times, each wait longer, and then waits for the person with what was thrown", async () => {
    const { outcome, waits, asked } = await called([broken]);
    expect(asked()).toBe(SEVERAL);
    expect(waits).toEqual([1_000, 2_000, 4_000, 8_000]);
    expect(outcome).toMatchObject({ ok: false, charged: false, failure: { code: "llm.provider_threw_the_same", retryable: false, thrown: { account: { errorClass: "TypeError" } } }, retry: { stop: "same_throw" } });
  });

  it("t1131 finding 12: ends no task, so a new call asks again as many times", async () => {
    expect((await called([broken])).asked()).toBe(SEVERAL);
    expect((await called([...Array.from({ length: SEVERAL - 1 }, () => broken), () => ANSWER])).outcome.ok).toBe(true);
  });

  it("t1131 finding 12: another message, another line or another kind of failure starts the count over", async () => {
    let at = 0;
    const varied = await called([() => {
      at += 1;
      throw new Error(`ask ${at}`);
    }], { maxAttempts: 20 });
    expect(varied.asked()).toBe(20);
    const lines = await called(Array.from({ length: 20 }, (_each, index) => (index % 2 ? broken : elsewhere)), { maxAttempts: 20 });
    expect(lines.asked()).toBe(20);
    const between = await called([broken, broken, broken, broken, busy(0), broken, broken, broken, broken, () => ANSWER]);
    expect(between.outcome.ok).toBe(true);
  });

  it("t1131 finding 12: a connection that fails the same way each time is the service, and is waited for", async () => {
    for (const code of ["ECONNREFUSED", "ECONNRESET", "UND_ERR_SOCKET", "ETIMEDOUT"]) {
      const { outcome, asked } = await called([() => { throw new TypeError("fetch failed", { cause: { code } }); }], { maxAttempts: 12 });
      expect(asked()).toBe(12);
      expect(outcome.retry.stop).toBe("attempts_allowed");
    }
  });

  it("t1131 finding 12: a deadline a provider answers with a throw of its own is a timeout, never a throw nobody named", async () => {
    const provider: ModelProvider = {
      metadata: { provider: "scripted", model: "scripted" },
      runTask: async (_request, execution) => await new Promise((_resolve, reject) => { execution!.signal!.addEventListener("abort", () => reject(new DOMException("This operation was aborted", "AbortError"))); })
    };
    const outcome = await automationStudioLlmProviderCall({ provider, request: { ...request, timeoutMs: 5 }, now: Date.now });
    expect(outcome).toMatchObject({ ok: false, failure: { code: "llm.provider_timeout" } });
  });
});

describe("a provider that says to come back later than Core ever sleeps", () => {
  it("t1131 finding 14: is asked once, slept on not at all, and the failure says when", async () => {
    const { outcome, waits, asked } = await called([busy(31_536_000_000)], { now: 1_000_000 });
    expect(asked()).toBe(1);
    expect(waits).toEqual([]);
    expect(outcome).toMatchObject({ ok: false, failure: { code: "llm.provider_asked_to_wait", retryable: false, status: 429, refusal: { status: 429, comeBackAtMs: 31_537_000_000 } }, retry: { stop: "asked_to_wait" } });
  });

  it("t1131 finding 14: keeps what the provider said beside when it said to come back", async () => {
    const refusal = { status: 529, contentType: "application/json", bodyBytes: 12, error: { code: null, type: "overloaded_error", param: null, message: "Overloaded" }, withheld: [], request: null };
    const { outcome } = await called([() => { throw new AutomationStudioLlmProviderError("llm.provider_http_error", "busy", true, 529, undefined, undefined, refusal, undefined, undefined, undefined, 120_000); }]);
    expect(outcome).toMatchObject({ ok: false, failure: { refusal: { ...refusal, comeBackAtMs: 120_000 } } });
  });

  it("t1131 finding 14: one within the longest wait is waited for in full, as before", async () => {
    let asked = 0;
    const { outcome, waits } = await called([() => {
      asked += 1;
      return asked === 1 ? busy(45_000)() : ANSWER;
    }]);
    expect(outcome.ok).toBe(true);
    expect(waits).toEqual([45_000]);
  });
});
