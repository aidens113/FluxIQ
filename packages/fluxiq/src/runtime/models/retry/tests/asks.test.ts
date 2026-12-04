// The wait between a failed ask and the run's next one, whichever call makes it (t1131 finding 5): `../asks.ts`.

import { describe, expect, it } from "vitest";
import type { ModelProvider, ModelRequest } from "../../contracts/index.ts";
import { AutomationStudioLlmProviderError } from "../../failures/index.ts";
import { automationStudioLlmProviderCall } from "../call.ts";
import { AutomationStudioLlmModelPacing } from "../pacing.ts";
import { automationStudioLlmModelWait } from "../wait.ts";

const request: ModelRequest = { requestId: "request.asks", idempotencyKey: "request.asks", timeoutMs: 20_000 };
const ANSWER = { response: { kind: "diagnosis", summary: "The control moved." } };
const fault = (code: "llm.provider_timeout" | "llm.provider_http_error" | "llm.provider_auth_failed" | "llm.provider_malformed_response", status?: number) => (): never => { throw new AutomationStudioLlmProviderError(code, "failed", code === "llm.provider_http_error", status); };
const timeout = fault("llm.provider_timeout");

/** A run whose waits are listed and not slept, and its calls, each to a provider that does `steps` in turn. */
function run(signal?: AbortSignal) {
  const waits: number[] = [];
  const pacing = new AutomationStudioLlmModelPacing({ sleep: async (ms) => { waits.push(ms); }, ...(signal ? { signal } : {}) });
  const call = async (steps: readonly (() => unknown)[], options: Partial<Parameters<typeof automationStudioLlmProviderCall>[0]> = {}) => {
    let asked = 0;
    const provider: ModelProvider = { metadata: { provider: "scripted", model: "scripted" }, runTask: async () => steps[Math.min(asked++, steps.length - 1)]!() };
    const outcome = await AutomationStudioLlmModelPacing.within(pacing, async () => await automationStudioLlmProviderCall({ provider, request, now: () => 0, ...options }));
    return { outcome, asked };
  };
  return { waits, pacing, call };
}

describe("the wait between a run's failed ask and its next", () => {
  it("t1131 finding 5: is taken by the next call, before it sends anything, and goes on from the run's failures", async () => {
    const { waits, call } = run();
    for (let each = 0; each < 4; each += 1) await call([timeout]);
    expect(waits).toEqual([1_000, 2_000, 4_000]);
    // A call's own retries go on from them too.
    expect((await call([fault("llm.provider_http_error", 503), () => ANSWER])).outcome.ok).toBe(true);
    expect(waits).toEqual([1_000, 2_000, 4_000, 8_000, 16_000]);
  });

  it("t1131 finding 5: is said before it is taken, with what failed", async () => {
    const { call } = run();
    await call([timeout]);
    const said: unknown[] = [];
    await call([() => ANSWER], { onWait: async (wait, take) => {
      said.push(wait);
      await take();
    } });
    expect(said).toEqual([{ waitMs: 1_000, why: "no_answer", code: "llm.provider_timeout" }]);
  });

  it("t1131 finding 5: starts over once a reply comes, one that cannot be read included", async () => {
    for (const reply of [() => ANSWER, fault("llm.provider_malformed_response", 200)]) {
      const { waits, call } = run();
      await call([timeout]);
      await call([timeout]);
      await call([reply]);
      await call([timeout]);
      await call([timeout]);
      expect(waits).toEqual([1_000, 2_000, 1_000]);
    }
  });

  it("t1131 finding 5: is taken once, so a wait the run already took is not taken again", async () => {
    const { waits, pacing, call } = run();
    await call([timeout]);
    await AutomationStudioLlmModelPacing.within(pacing, async () => await automationStudioLlmModelWait(5_000));
    await call([() => ANSWER]);
    expect(waits).toEqual([5_000]);
  });

  it("t1131 finding 5: is the run's for every call inside it, a check's own pacing included", async () => {
    const { waits, pacing, call } = run();
    const held: number[] = [];
    await AutomationStudioLlmModelPacing.within(pacing, async () => await AutomationStudioLlmModelPacing.observing((ms) => { held.push(ms); }, async () => {
      const provider: ModelProvider = { metadata: { provider: "scripted", model: "scripted" }, runTask: async () => timeout() };
      await automationStudioLlmProviderCall({ provider, request, now: () => 0 });
    }));
    await call([() => ANSWER]);
    expect(waits).toEqual([1_000]);
    expect(held).toEqual([]);
  });

  it("t1131 finding 5: is owed for the second reply in a row that could not be used, where nothing waited after it", async () => {
    const { waits, pacing, call } = run();
    pacing.asks.unusable(1);
    await call([() => ANSWER]);
    expect(waits).toEqual([]);
    pacing.asks.unusable(3);
    await call([() => ANSWER]);
    expect(waits).toEqual([2_000]);
  });

  it("t1131 finding 5: is not taken after what only a person can put right, or after a Stop", async () => {
    const refused = run();
    await refused.call([fault("llm.provider_auth_failed", 401)]);
    await refused.call([() => ANSWER]);
    expect(refused.waits).toEqual([]);

    const stop = new AbortController();
    const stopped = run(stop.signal);
    await stopped.call([timeout]);
    stop.abort();
    const after = await stopped.call([() => ANSWER], { signal: stop.signal });
    expect(stopped.waits).toEqual([]);
    expect(after).toMatchObject({ asked: 0, outcome: { ok: false, failure: { provenance: { providerInvocation: "not_attempted" } } } });
  });
});
