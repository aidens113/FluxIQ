// What one call's clock bounds (t1131 finding 5): how long the provider may be silent, started over at each sign of the
// reply; the whole call only for a provider that gives no sign, and that only so often in a row (`../timeouts-in-a-row.ts`).

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AutomationStudioLlmProviderError } from "../../failures/index.ts";
import type { ModelProvider, ModelRequest } from "../../contracts/index.ts";
import { automationStudioLlmProviderCall } from "../call.ts";
import { automationStudioLlmTimeoutsInARow } from "../timeouts-in-a-row.ts";

const OLD_MOST_MS = 45_000;
const request: ModelRequest = { requestId: "request.silence", idempotencyKey: "request.silence", timeoutMs: 20_000 };
const ANSWER = { response: {}, usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15, estimatedCostUsd: 0.001 } };

type Run = NonNullable<ModelProvider["runTask"]>;
const provider = (run: Run): ModelProvider => ({ metadata: { provider: "scripted", model: "scripted" }, runTask: run });
const sleep = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });
/** A provider that says nothing at all until its signal ends it. */
const mute: Run = (_request, execution) => new Promise((_resolve, reject) => execution?.signal?.addEventListener("abort", () => reject(new AutomationStudioLlmProviderError("llm.provider_timeout", "ended", true)), { once: true }));

const call = (run: Run, extra: Partial<Parameters<typeof automationStudioLlmProviderCall>[0]> = {}) => automationStudioLlmProviderCall({ provider: provider(run), request, now: () => Date.now(), wait: async () => undefined, ...extra });

beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }); });
afterEach(() => { vi.useRealTimers(); });

async function settled<T>(work: Promise<T>): Promise<T> {
  let over = false;
  void work.then(() => { over = true; }, () => { over = true; });
  for (let moved = 0; moved < 2_000 && !over; moved += 1) await vi.advanceTimersByTimeAsync(1_000);
  return await work;
}

describe("a call whose reply keeps arriving", () => {
  it("t1131 finding 5: is read to its end past the old most a call could take, asked once and charged once", async () => {
    let asked = 0;
    const charged: unknown[] = [];
    const outcome = await settled(call(async (_request, execution) => {
      asked += 1;
      for (let piece = 0; piece < 12; piece += 1) {
        await sleep(15_000);
        execution?.progress?.();
      }
      return ANSWER;
    }, { again: (failure) => {
      charged.push(failure);
      return true;
    } }));
    expect(outcome).toMatchObject({ ok: true, result: ANSWER, retry: { stop: "answered", attempts: [], retries: 0 } });
    expect(asked).toBe(1);
    expect(charged).toEqual([]);
    expect(12 * 15_000).toBeGreaterThan(OLD_MOST_MS);
  });

  it("t1131 finding 5: is ended by the silence it falls into, not before, and is not counted as one that gave no sign", async () => {
    const started = Date.now();
    const timeouts = automationStudioLlmTimeoutsInARow({}, "decision")!;
    const outcome = await settled(call(async (asked, execution) => {
      await sleep(15_000);
      execution?.progress?.();
      await sleep(15_000);
      execution?.progress?.();
      return await mute(asked, execution);
    }, { maxAttempts: 1, timeouts }));
    expect(outcome).toMatchObject({ ok: false, failure: { code: "llm.provider_timeout" } });
    expect(Date.now() - started).toBeGreaterThanOrEqual(50_000);
    expect(Date.now() - started).toBeLessThan(53_000);
    expect(timeouts.count()).toBe(0);
  });

  it("t1131 finding 5: a Stop ends it at once, however much is still arriving", async () => {
    const stop = new AbortController();
    const started = Date.now();
    const working = call(async (_request, execution) => {
      for (;;) {
        await sleep(1_000);
        if (execution?.signal?.aborted) throw new AutomationStudioLlmProviderError("llm.provider_aborted", "ended");
        execution?.progress?.();
      }
    }, { signal: stop.signal });
    await vi.advanceTimersByTimeAsync(60_000);
    stop.abort();
    const outcome = await settled(working);
    expect(outcome).toMatchObject({ ok: false, failure: { code: "llm.provider_aborted" }, retry: { stop: "cancelled" } });
    expect(Date.now() - started).toBeLessThan(63_000);
  });
});

describe("a provider that gives no sign of a reply", () => {
  it("t1131 finding 5: is bounded by the whole call, and whoever asks again is told after five in a row that the person is needed", async () => {
    const run = {};
    const started = Date.now();
    let asked = 0;
    // A call out of time is asked again by whoever made it, never inside itself (`../decision.ts`).
    const ask = async () => await settled(call((each, execution) => {
      asked += 1;
      return mute(each, execution);
    }, { timeouts: automationStudioLlmTimeoutsInARow(run, "decision") }));
    for (let each = 0; each < 4; each += 1) expect(await ask()).toMatchObject({ ok: false, failure: { code: "llm.provider_timeout", retryable: true }, retry: { stop: "not_retryable" } });
    expect(Date.now() - started).toBeGreaterThanOrEqual(4 * request.timeoutMs);
    expect(await ask()).toMatchObject({ ok: false, charged: false, failure: { code: "llm.provider_timed_out_the_same", retryable: false }, retry: { stop: "same_timeout" } });
    expect(asked).toBe(5);
    // Told once: a resume asks again.
    expect(automationStudioLlmTimeoutsInARow(run, "decision")!.count()).toBe(0);
  });

  it("t1131 finding 5: the count runs on across a run's calls, by kind of ask, and an answer or another failure starts it over", async () => {
    const run = {};
    const decisions = automationStudioLlmTimeoutsInARow(run, "decision")!;
    const judged = automationStudioLlmTimeoutsInARow(run, "loop_verification")!;
    for (let each = 0; each < 3; each += 1) await settled(call(mute, { maxAttempts: 1, timeouts: decisions }));
    await settled(call(mute, { maxAttempts: 1, timeouts: judged }));
    expect([decisions.count(), judged.count()]).toEqual([3, 1]);
    await settled(call(async () => ANSWER, { timeouts: decisions }));
    expect([decisions.count(), judged.count()]).toEqual([0, 1]);
    await settled(call(mute, { maxAttempts: 1, timeouts: decisions }));
    await settled(call(async () => { throw new AutomationStudioLlmProviderError("llm.provider_rate_limited", "busy", true, 429); }, { maxAttempts: 1, timeouts: decisions }));
    expect(decisions.count()).toBe(0);
    // Another run's count is its own.
    expect(automationStudioLlmTimeoutsInARow({}, "loop_verification")!.count()).toBe(0);
  });

  it("t1131 finding 5: a caller whose own deadline ended the last of them is told at its next call, with nothing sent", async () => {
    const run = {};
    const timeouts = automationStudioLlmTimeoutsInARow(run, "loop_verification")!;
    for (let each = 0; each < 5; each += 1) {
      const cut = new AbortController();
      setTimeout(() => cut.abort(new DOMException("The check reached its deadline.", "TimeoutError")), 1_000);
      const outcome = await settled(call(mute, { signal: cut.signal, timeouts }));
      expect(outcome).toMatchObject({ ok: false, failure: { code: "llm.provider_timeout" }, retry: { stop: "cancelled" } });
    }
    let asked = 0;
    const outcome = await settled(call(async () => {
      asked += 1;
      return ANSWER;
    }, { timeouts }));
    expect(asked).toBe(0);
    expect(outcome).toMatchObject({ ok: false, failure: { code: "llm.provider_timed_out_the_same", provenance: { providerInvocation: "not_attempted" } } });
    expect((await settled(call(async () => ANSWER, { timeouts }))).ok).toBe(true);
  });

  it("t1131 finding 5: a Stop is never counted", async () => {
    const timeouts = automationStudioLlmTimeoutsInARow({}, "decision")!;
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 1_000);
    await settled(call(mute, { signal: stop.signal, timeouts }));
    expect(timeouts.count()).toBe(0);
  });
});
