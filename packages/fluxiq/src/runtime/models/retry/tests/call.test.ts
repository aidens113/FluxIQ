// What a retried provider call actually does, and what it writes down.
//
// The clock and the waiting are injected, so these assert the loop's arithmetic
// rather than the passage of time: a test that really waited four seconds to
// prove a backoff would be a test nobody runs. The scripted provider advances
// the clock by however long each attempt is supposed to have taken, and the
// scripted wait advances it by whatever it was asked to wait -- so elapsed time
// in these tests is exactly the time the loop believes it spent.

import { describe, expect, it } from "vitest";
import { AutomationStudioLlmProviderError } from "../../failures/index.ts";
import type { ModelProvider, ModelRequest } from "../../contracts/index.ts";
import { automationStudioLlmProviderCall } from "../call.ts";
import { AUTOMATION_STUDIO_LLM_PROVIDER_RETRY_LIMITS } from "../limits.ts";
import { AutomationStudioLlmModelPacing } from "../pacing.ts";
import { automationStudioLlmModelWait } from "../wait.ts";

const LIMITS = AUTOMATION_STUDIO_LLM_PROVIDER_RETRY_LIMITS;
const ANSWER = { response: { kind: "diagnosis", summary: "The control moved." } };
const FIRST_BACKOFF_MS = LIMITS.baseWaitMs;

describe("a provider call that meets a temporary fault", () => {
  it("asks again on a 429, honouring the wait the provider asked for", async () => {
    const clock = scriptedClock();
    const waits: number[] = [];
    // A structurally typed failure, because that is the shape a foreign adapter
    // that carries a Retry-After would throw.
    const provider = answering(clock, [{ throws: { code: "llm.provider_rate_limited", retryable: true, status: 429, message: "rate limited", retryAfter: "2" } }, { returns: ANSWER }]);
    const outcome = await automationStudioLlmProviderCall({ provider: provider.provider, request: request(), now: clock.now, wait: recordWaits(clock, waits) });

    expect(outcome.ok).toBe(true);
    expect(provider.asked).toBe(2);
    expect(waits).toEqual([2_000]);
    expect(outcome.retry.stop).toBe("answered");
    expect(outcome.retry.retries).toBe(1);
    expect(outcome.retry.waitedMs).toBe(2_000);
    expect(outcome.retry.attempts).toEqual([
      { attempt: 1, code: "llm.provider_rate_limited", status: 429, retryable: true, elapsedMs: 0, waitedMs: 2_000, waitSource: "provider_hint" }
    ]);
  });

  it("asks again on a 500, each wait twice the last when the provider asked for nothing", async () => {
    const clock = scriptedClock();
    const waits: number[] = [];
    const provider = answering(clock, [
      { throws: new AutomationStudioLlmProviderError("llm.provider_http_error", "upstream", true, 500) },
      { throws: new AutomationStudioLlmProviderError("llm.provider_http_error", "upstream", true, 500) },
      { returns: ANSWER }
    ]);
    const outcome = await automationStudioLlmProviderCall({ provider: provider.provider, request: request(), now: clock.now, wait: recordWaits(clock, waits) });

    expect(outcome.ok).toBe(true);
    expect(provider.asked).toBe(3);
    expect(waits).toEqual([FIRST_BACKOFF_MS, FIRST_BACKOFF_MS * 2]);
    expect(outcome.retry.retries).toBe(2);
    expect(outcome.retry.attempts.map((attempt) => attempt.waitSource)).toEqual(["backoff", "backoff"]);
    expect(outcome.retry.attempts.map((attempt) => attempt.status)).toEqual([500, 500]);
  });

  it("keeps asking past the old three attempts until the provider answers (t1131)", async () => {
    const clock = scriptedClock();
    const busy = Array.from({ length: 9 }, () => ({ throws: rateLimited() }));
    const provider = answering(clock, [...busy, { returns: ANSWER }]);
    const outcome = await automationStudioLlmProviderCall({ provider: provider.provider, request: request(), now: clock.now, wait: recordWaits(clock, []) });

    expect(outcome.ok).toBe(true);
    expect(provider.asked).toBe(10);
    expect(outcome.retry.stop).toBe("answered");
    expect(outcome.retry.attempts).toHaveLength(9);
  });

  it("stops at the attempts its caller allowed, under that name, with the provider's own failure", async () => {
    const clock = scriptedClock();
    const provider = answering(clock, [{ throws: rateLimited() }, { throws: rateLimited() }, { throws: rateLimited() }, { returns: ANSWER }]);
    const outcome = await automationStudioLlmProviderCall({ provider: provider.provider, request: request(), now: clock.now, maxAttempts: 3, wait: recordWaits(clock, []) });

    expect(outcome.ok).toBe(false);
    expect(provider.asked).toBe(3);
    expect(outcome.retry.stop).toBe("attempts_allowed");
    // The failure the caller reports is the provider's own, not the loop's.
    expect(outcome.ok === false && outcome.failure.code).toBe("llm.provider_rate_limited");
  });
});

// t1136: a scripted model whose script was done threw a plain `Error` and was asked over 900 times in minutes.
describe("a provider call that meets a throw nobody named", () => {
  it("asks again after waits that grow to the longest and stay there, until it answers", async () => {
    const clock = scriptedClock();
    const waits: number[] = [];
    const provider = answering(clock, [...Array.from({ length: 9 }, (_each, at) => ({ throws: new Error(`the script is done, ask ${at}`) })), { returns: ANSWER }]);
    const outcome = await automationStudioLlmProviderCall({ provider: provider.provider, request: request(), now: clock.now, wait: recordWaits(clock, waits) });

    expect(outcome.ok).toBe(true);
    expect(waits).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000, 60_000]);
    expect(outcome.retry.attempts.every((attempt) => attempt.code === "llm.provider_request_failed" && attempt.retryable)).toBe(true);
  });

  it("is asked 15 times in its first 10 minutes, and a Stop ends it in a wait", async () => {
    const clock = scriptedClock();
    const controller = new AbortController();
    let asked = 0;
    const askedAt: number[] = [];
    const provider: ModelProvider = {
      metadata: { provider: "scripted", model: "scripted" },
      runTask: async () => {
        asked += 1;
        askedAt.push(clock.now());
        throw new Error(`the script is done, ask ${asked}`);
      }
    };
    const outcome = await automationStudioLlmProviderCall({
      provider, request: request(), now: clock.now, signal: controller.signal,
      wait: async (milliseconds) => {
        clock.advance(milliseconds);
        if (clock.now() >= 600_000) controller.abort();
      }
    });

    expect(asked).toBe(15);
    expect(askedAt.at(-1)).toBeLessThan(600_000);
    expect(outcome.retry.stop).toBe("cancelled");
  });

  it("asks once where the throw is a saved key that cannot be opened, which only a person can put right", async () => {
    const clock = scriptedClock();
    for (const code of ["legacy_recovery_required", "host_protection_unavailable", "ciphertext_invalid"]) {
      const provider = answering(clock, [{ throws: Object.assign(new Error("This saved key cannot be opened."), { code }) }]);
      const outcome = await automationStudioLlmProviderCall({ provider: provider.provider, request: request(), now: clock.now, wait: recordWaits(clock, []) });
      expect(provider.asked).toBe(1);
      expect(outcome.ok === false && outcome.failure).toMatchObject({ code: "llm.provider_secret_unavailable", provenance: { providerInvocation: "not_attempted" } });
    }
  });
});

describe("a wait's own account", () => {
  it("is handed to the caller to say, and taken by it", async () => {
    const clock = scriptedClock();
    const said: { waitMs: number; code: string }[] = [];
    const provider = answering(clock, [{ throws: rateLimited() }, { throws: new Error("reset") }, { returns: ANSWER }]);
    const outcome = await automationStudioLlmProviderCall({
      provider: provider.provider, request: request(), now: clock.now, wait: recordWaits(clock, []),
      onWait: async (wait, take) => {
        said.push(wait);
        await take();
      }
    });
    expect(outcome.ok).toBe(true);
    expect(said).toEqual([{ waitMs: 1_000, code: "llm.provider_rate_limited" }, { waitMs: 2_000, code: "llm.provider_request_failed", thrown: expect.objectContaining({ account: { errorClass: "Error" } }) }]);
    expect(clock.now()).toBe(3_000);
  });

  it("is slept by the run it is in, and a Stop of the run ends it where the call has no signal of its own", async () => {
    const run = new AbortController();
    const slept: number[] = [];
    let asked = 0;
    const provider: ModelProvider = {
      metadata: { provider: "scripted", model: "scripted" },
      runTask: async () => {
        asked += 1;
        if (asked > 3) return ANSWER;
        throw new Error("reset");
      }
    };
    const told: number[] = [];
    const sleep = async (ms: number, signal?: AbortSignal): Promise<void> => {
      slept.push(ms);
      expect(signal).toBeDefined();
    };
    const pacing = new AutomationStudioLlmModelPacing({ signal: run.signal, waiting: (ms) => { told.push(ms); }, sleep });
    const outcome = await AutomationStudioLlmModelPacing.within(pacing, () => automationStudioLlmProviderCall({ provider, request: request(), now: Date.now }));
    expect(outcome.ok).toBe(true);
    expect(slept).toEqual([1_000, 2_000, 4_000]);
    expect(told).toEqual(slept);
    // Stopped: the next wait is none at all.
    run.abort();
    await AutomationStudioLlmModelPacing.within(pacing, () => automationStudioLlmModelWait(60_000));
    expect(slept).toHaveLength(3);
  });

  it("is never one timer longer than a timer can be, however long the wait", async () => {
    const slept: number[] = [];
    const days = 40 * 24 * 60 * 60 * 1_000;
    await AutomationStudioLlmModelPacing.within(new AutomationStudioLlmModelPacing({ sleep: async (ms) => { slept.push(ms); } }), () => automationStudioLlmModelWait(days));
    expect(slept.every((ms) => ms <= 2_147_483_647)).toBe(true);
    expect(slept.reduce((sum, ms) => sum + ms, 0)).toBe(days);
  });
});

describe("a provider call that meets a deterministic refusal", () => {
  it("asks once for a 400 and reports it, spending nothing on being told twice", async () => {
    const clock = scriptedClock();
    const provider = answering(clock, [{ throws: new AutomationStudioLlmProviderError("llm.provider_http_error", "invalid request", false, 400) }]);
    const outcome = await automationStudioLlmProviderCall({
      provider: provider.provider,
      request: request(),
      now: clock.now,
      wait: async () => { throw new Error("nothing may wait for a refusal that will answer the same way."); }
    });

    expect(provider.asked).toBe(1);
    expect(outcome.ok).toBe(false);
    expect(outcome.retry.stop).toBe("not_retryable");
    expect(outcome.retry.retries).toBe(0);
    expect(outcome.retry.waitedMs).toBe(0);
    expect(outcome.retry.addedMs).toBe(0);
  });

  it("asks once when the account has no balance left: the budget gone ends the call", async () => {
    const clock = scriptedClock();
    const provider = answering(clock, [{ throws: new AutomationStudioLlmProviderError("llm.provider_balance_exhausted", "no balance", false, 402) }]);
    const outcome = await automationStudioLlmProviderCall({ provider: provider.provider, request: request(), now: clock.now, wait: recordWaits(clock, []) });

    expect(provider.asked).toBe(1);
    expect(outcome.retry.stop).toBe("not_retryable");
    expect(outcome.ok === false && outcome.failure.code).toBe("llm.provider_balance_exhausted");
  });

  it("asks once for a rejected credential", async () => {
    const clock = scriptedClock();
    const provider = answering(clock, [{ throws: new AutomationStudioLlmProviderError("llm.provider_auth_failed", "credential", false, 401) }]);
    const outcome = await automationStudioLlmProviderCall({ provider: provider.provider, request: request(), now: clock.now, wait: recordWaits(clock, []) });

    expect(provider.asked).toBe(1);
    expect(outcome.retry.stop).toBe("not_retryable");
  });
});

describe("what a retried call records", () => {
  it("goes on past the old 60 s per-call clock when every attempt is slow, and says what retrying added", async () => {
    const clock = scriptedClock();
    // Every attempt burns its whole 25 000 ms deadline, which is the Lab's.
    const provider = answering(clock, [{ throws: rateLimited(), takesMs: 25_000 }, { throws: rateLimited(), takesMs: 25_000 }, { throws: rateLimited(), takesMs: 25_000 }, { returns: ANSWER }]);
    const outcome = await automationStudioLlmProviderCall({ provider: provider.provider, request: request({ timeoutMs: 25_000 }), now: clock.now, wait: recordWaits(clock, []) });

    expect(provider.asked).toBe(4);
    expect(outcome.retry.stop).toBe("answered");
    expect(clock.now()).toBeGreaterThan(60_000);
  });

  it("counts every wait and every retried attempt in what retrying added", async () => {
    const clock = scriptedClock();
    const provider = answering(clock, [{ throws: rateLimited() }, { returns: ANSWER, takesMs: 4_000 }]);
    const outcome = await automationStudioLlmProviderCall({ provider: provider.provider, request: request(), now: clock.now, wait: recordWaits(clock, []) });

    // The first backoff, plus the retried attempt's own 4 000 ms. A call that
    // answers first time adds nothing at all.
    expect(outcome.retry.addedMs).toBe(FIRST_BACKOFF_MS + 4_000);
  });

  it("stops when the caller's signal is aborted while it is waiting", async () => {
    const clock = scriptedClock();
    const controller = new AbortController();
    const provider = answering(clock, [{ throws: rateLimited() }, { returns: ANSWER }]);
    const outcome = await automationStudioLlmProviderCall({
      provider: provider.provider,
      request: request(),
      now: clock.now,
      signal: controller.signal,
      wait: async () => { controller.abort(); }
    });

    expect(provider.asked).toBe(1);
    expect(outcome.retry.stop).toBe("cancelled");
    // The fault reported is the one that was actually met, not the cancellation.
    expect(outcome.ok === false && outcome.failure.code).toBe("llm.provider_rate_limited");
  });

  it("ends a real wait at once on the caller's Stop (t1131)", async () => {
    const controller = new AbortController();
    let asked = 0;
    const provider: ModelProvider = {
      metadata: { provider: "deepseek", model: "deepseek-flash" },
      runTask: async () => {
        asked += 1;
        setTimeout(() => controller.abort(), 20);
        throw rateLimited();
      }
    };
    const from = Date.now();
    const outcome = await automationStudioLlmProviderCall({ provider, request: request(), now: Date.now, signal: controller.signal });

    expect(asked).toBe(1);
    expect(outcome.retry.stop).toBe("cancelled");
    expect(Date.now() - from).toBeLessThan(FIRST_BACKOFF_MS);
  });

  it("ends a request whose Stop lands while the provider is starting it, and asks no more", async () => {
    const controller = new AbortController();
    let asked = 0;
    const provider: ModelProvider = {
      metadata: { provider: "deepseek", model: "deepseek-flash" },
      runTask: () => {
        asked += 1;
        // Stopped in the same turn the provider is asked: nothing after this would ever hear it.
        controller.abort();
        return new Promise<never>(() => undefined);
      }
    };
    const outcome = await automationStudioLlmProviderCall({ provider, request: request({ timeoutMs: 60_000 }), now: Date.now, signal: controller.signal });

    expect(asked).toBe(1);
    expect(outcome.retry.stop).toBe("cancelled");
  });

  it("ends a request in flight at once on the caller's Stop, and asks no more", async () => {
    const controller = new AbortController();
    let asked = 0;
    const provider: ModelProvider = {
      metadata: { provider: "deepseek", model: "deepseek-flash" },
      runTask: async () => {
        asked += 1;
        setTimeout(() => controller.abort(), 20);
        return await new Promise<never>(() => undefined);
      }
    };
    const outcome = await automationStudioLlmProviderCall({ provider, request: request({ timeoutMs: 60_000 }), now: Date.now, signal: controller.signal });

    expect(asked).toBe(1);
    expect(outcome.retry.stop).toBe("cancelled");
  });
});

function rateLimited(): AutomationStudioLlmProviderError {
  return new AutomationStudioLlmProviderError("llm.provider_rate_limited", "rate limited", true, 429);
}

type ScriptedClock = { now: () => number; advance: (milliseconds: number) => void };

/** A clock that moves only when a test says it moved. */
function scriptedClock(): ScriptedClock {
  let at = 0;
  return { now: () => at, advance: (milliseconds) => { at += milliseconds; } };
}

/**
 * A provider that answers a scripted list, one entry per attempt, and advances
 * the clock by however long that attempt took.
 *
 * A `throws` entry is thrown exactly as written, so a test can throw the real
 * failure class or the structurally typed shape a foreign adapter would.
 */
function answering(
  clock: ScriptedClock,
  script: readonly ({ returns: unknown; takesMs?: number } | { throws: unknown; takesMs?: number })[]
): { provider: ModelProvider; readonly asked: number } {
  let asked = 0;
  const provider: ModelProvider = {
    metadata: { provider: "deepseek", model: "deepseek-flash" },
    runTask: async () => {
      const step = script[asked];
      asked += 1;
      if (step === undefined) throw new Error(`The provider was asked ${asked} times and the script has ${script.length} answers.`);
      clock.advance(step.takesMs ?? 0);
      if ("throws" in step) throw step.throws;
      return step.returns;
    }
  };
  return { provider, get asked() { return asked; } };
}

/** A wait that spends the clock but not the suite's wall time. */
function recordWaits(clock: ScriptedClock, waits: number[]): (milliseconds: number) => Promise<void> {
  return async (milliseconds) => {
    waits.push(milliseconds);
    clock.advance(milliseconds);
  };
}

/**
 * The one field the loop reads off a request, plus the identity a provider echoes.
 *
 * Built by hand rather than packed: this exercises the retry loop, and packing a
 * real context would put a hundred lines of instruction resolution between the
 * test and what it asserts.
 */
function request(overrides: Partial<ModelRequest> = {}): ModelRequest {
  return { requestId: "request.retried", idempotencyKey: "request.retried", timeoutMs: 20_000, ...overrides };
}
