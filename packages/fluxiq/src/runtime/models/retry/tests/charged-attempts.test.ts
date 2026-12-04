// Each attempt of one call told as it fails, before the wait, so that each is charged and the next admitted (t1131 finding 5):
// `again` is where the harness does both (`../../../llm/build-purse/call-admission.ts`).

import { describe, expect, it } from "vitest";
import { AutomationStudioLlmProviderError } from "../../failures/index.ts";
import type { ModelProvider, ModelRequest } from "../../contracts/index.ts";
import { automationStudioLlmProviderCall } from "../call.ts";

const request: ModelRequest = { requestId: "request.charged", idempotencyKey: "request.charged", timeoutMs: 20_000 };
const USAGE = { inputTokens: 90_000, outputTokens: 12, totalTokens: 90_012, estimatedCostUsd: 0.009 };

function failing(code: "llm.provider_network_error" | "llm.provider_timeout"): AutomationStudioLlmProviderError {
  return new AutomationStudioLlmProviderError(code, "failed", true, undefined, undefined, undefined, undefined, undefined, undefined, USAGE);
}

function provider(run: ModelProvider["runTask"]): ModelProvider {
  return { metadata: { provider: "scripted", model: "scripted" }, runTask: run };
}

describe("the attempts of one call", () => {
  it("t1131 finding 5: are each told as they fail, with what they cost, and kept on the account", async () => {
    const told: unknown[] = [];
    let asked = 0;
    const outcome = await automationStudioLlmProviderCall({
      provider: provider(async () => {
        asked += 1;
        if (asked <= 3) throw failing("llm.provider_network_error");
        return { response: {} };
      }),
      request, now: () => 0, wait: async () => undefined,
      again: (failure) => {
        told.push(failure.paid);
        return true;
      }
    });
    expect(outcome.ok).toBe(true);
    expect(told).toEqual([USAGE, USAGE, USAGE]);
    expect(outcome.retry.attempts.map((attempt) => attempt.usage)).toEqual([USAGE, USAGE, USAGE]);
  });

  it("t1131 finding 5: end when the next is not admitted, with nothing more waited for and the fault that was met", async () => {
    let asked = 0;
    const waits: number[] = [];
    const outcome = await automationStudioLlmProviderCall({
      provider: provider(async () => {
        asked += 1;
        throw failing("llm.provider_network_error");
      }),
      request, now: () => 0, wait: async (ms) => { waits.push(ms); },
      again: () => asked < 3
    });
    expect(asked).toBe(3);
    expect(waits).toEqual([1_000, 2_000]);
    expect(outcome).toMatchObject({ ok: false, charged: true, refused: true, failure: { code: "llm.provider_network_error" }, retry: { stop: "budget" } });
  });

  it("t1131 finding 5: a call ended by its deadline or a Stop carries what its adapter had measured", async () => {
    for (const stopped of [false, true]) {
      const stop = new AbortController();
      const outcome = await automationStudioLlmProviderCall({
        provider: provider(async (_request, execution) => await new Promise((_resolve, reject) => {
          execution!.signal!.addEventListener("abort", () => reject(failing("llm.provider_timeout")));
          if (stopped) setTimeout(() => stop.abort(), 5);
        })),
        request: { ...request, timeoutMs: stopped ? 20_000 : 5 }, now: Date.now, signal: stop.signal
      });
      expect(outcome).toMatchObject({ ok: false, failure: { paid: USAGE } });
    }
  });

  it("t1131 finding 5: one ended before it could begin was not sent", async () => {
    const outcome = await automationStudioLlmProviderCall({ provider: provider(async () => ({})), request, now: () => 0, signal: AbortSignal.abort() });
    expect(outcome).toMatchObject({ ok: false, failure: { code: "llm.provider_aborted", provenance: { providerInvocation: "not_attempted" } } });
  });
});
