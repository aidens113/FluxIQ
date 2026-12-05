// What a provider call that fails says it cost, by the adapter that made it (t1131 finding 5): what was sent, as measured or as
// the provider counted it, and what had arrived. Refused before generating, or never sent, nothing (t966).

import { describe, expect, it } from "vitest";
import { automationStudioAnthropicMessage, estimateAutomationStudioAnthropicCostUsd } from "../providers/anthropic/index.ts";
import { automationStudioDeepSeekCompletion, estimateAutomationStudioDeepSeekCostUsd } from "../providers/deepseek/index.ts";
import { AutomationStudioLlmProviderError, automationStudioLlmProviderFailureCharge, normalizedAutomationStudioLlmProviderFailure } from "../failures/index.ts";

const model = "claude-sonnet-5-5" as const;
const secret = "mock-model-key-only";
const BODY = JSON.stringify({ messages: [{ role: "user", content: "x".repeat(3_000) }] });
const BODY_TOKENS = Math.ceil(Buffer.byteLength(BODY, "utf8") / 3);
const START = { type: "message_start", message: { type: "message", role: "assistant", model, content: [], stop_reason: null, usage: { input_tokens: 400, output_tokens: 1, cache_read_input_tokens: 89_600, cache_creation_input_tokens: 0 } } };
const TEXT = [{ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }, { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "y".repeat(90) } }];

/** A stream of `events`, then its end: closed, errored, or left open. */
function stream(events: readonly unknown[], end: "closed" | "dropped" | "open"): Response {
  return new Response(new ReadableStream({
    start(controller) {
      for (const event of events) controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`));
      if (end === "closed") controller.close();
      if (end === "dropped") setTimeout(() => controller.error(Object.assign(new TypeError("terminated"), { cause: { code: "UND_ERR_SOCKET" } })), 5);
    }
  }), { headers: { "content-type": "text/event-stream" } });
}

/** A send that answers nothing and ends as `fetch` does when its signal aborts. */
const unanswered: typeof fetch = async (_url, init) => await new Promise<Response>((_resolve, reject) => {
  init?.signal?.addEventListener("abort", () => reject(new DOMException("This operation was aborted", "AbortError")));
});

async function failureOf(call: Promise<unknown>): Promise<AutomationStudioLlmProviderError> {
  try {
    await call;
  } catch (error) {
    expect(error).toBeInstanceOf(AutomationStudioLlmProviderError);
    return error as AutomationStudioLlmProviderError;
  }
  throw new Error("it should have failed");
}

async function anthropic(fetchImpl: typeof fetch, options: { timeoutMs?: number; signal?: AbortSignal; key?: () => Promise<string> } = {}): Promise<AutomationStudioLlmProviderError> {
  return await failureOf(automationStudioAnthropicMessage({
    body: BODY, model, timeoutMs: options.timeoutMs ?? 2_000, maxResponseBytes: 100_000, taskKind: "record_review", resolveKey: options.key ?? (async () => secret),
    screenMessage: (value) => value, fetchImpl, readAnswer: (text) => text, ...(options.signal ? { signal: options.signal } : {})
  }));
}

async function deepSeek(fetchImpl: typeof fetch, timeoutMs = 2_000): Promise<AutomationStudioLlmProviderError> {
  return await failureOf(automationStudioDeepSeekCompletion({
    body: BODY, model: "deepseek-flash", timeoutMs, maxResponseBytes: 100_000, now: () => 0, requestId: "request", idempotencyKey: "request", taskKind: "record_review",
    resolveKey: async () => secret, screenMessage: (value) => value, requestShape: () => ({ bodyBytes: 1 }), fetchImpl, readEnvelope: () => { throw new Error("unread"); }
  }));
}

const chargeOf = (error: unknown) => automationStudioLlmProviderFailureCharge(normalizedAutomationStudioLlmProviderFailure(error)).kind;

describe("an Anthropic call that fails after its reply began", () => {
  it("t1131 finding 5: is charged its input as the provider counts it and the output that arrived, when the stream drops", async () => {
    const error = await anthropic(async () => stream([START, ...TEXT], "dropped"));
    expect(error).toMatchObject({ code: "llm.provider_network_error", retryable: true, paid: { inputTokens: 90_000, outputTokens: 30, totalTokens: 90_030, cacheHitInputTokens: 89_600 } });
    expect(error.paid?.estimatedCostUsd).toBeCloseTo(estimateAutomationStudioAnthropicCostUsd(90_000, 30, 89_600, model), 12);
  });

  it("t1131 finding 5: when the stream ends early, ends in the provider's own error, or runs past the deadline or a Stop", async () => {
    const early = await anthropic(async () => stream([START, ...TEXT], "closed"));
    const overloaded = await anthropic(async () => stream([START, ...TEXT, { type: "error", error: { type: "overloaded_error", message: "Overloaded" } }], "open"));
    const late = await anthropic(async () => stream([START, ...TEXT], "open"), { timeoutMs: 40 });
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 40);
    const stopped = await anthropic(async () => stream([START, ...TEXT], "open"), { signal: stop.signal });
    expect([early.code, overloaded.status, late.code, stopped.code]).toEqual(["llm.provider_malformed_response", 529, "llm.provider_timeout", "llm.provider_aborted"]);
    for (const error of [early, overloaded, late, stopped]) expect(error.paid).toMatchObject({ inputTokens: 90_000, outputTokens: 30 });
  });

  it("charges the final count once the reply's end gave one", async () => {
    const error = await anthropic(async () => stream([START, ...TEXT, { type: "content_block_stop", index: 0 }, { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 22 } }], "dropped"));
    expect(error.paid).toMatchObject({ inputTokens: 90_000, outputTokens: 22 });
  });
});

describe("an Anthropic call that fails before its reply began", () => {
  it("t1131 finding 5: is charged what was sent, as measured, where it was sent and nothing came back", async () => {
    const silent = await anthropic(unanswered, { timeoutMs: 20 });
    const reset = await anthropic(async () => { throw new TypeError("fetch failed", { cause: { code: "ECONNRESET" } }); });
    expect([silent.code, reset.code]).toEqual(["llm.provider_timeout", "llm.provider_network_error"]);
    for (const error of [silent, reset]) expect(error.paid).toEqual({ inputTokens: BODY_TOKENS, outputTokens: 0, totalTokens: BODY_TOKENS, cacheHitInputTokens: 0, cacheMissInputTokens: BODY_TOKENS, cacheWriteInputTokens: 0, estimatedCostUsd: estimateAutomationStudioAnthropicCostUsd(BODY_TOKENS, 0, 0, model) });
  });

  it("t966: is charged nothing where the provider refused it, the stream's own first word included", async () => {
    const refused = [401, 400, 429, 500, 529].map(async (status) => await anthropic(async () => new Response(JSON.stringify({ error: { message: "no", type: "no" } }), { status, headers: { "content-type": "application/json" } })));
    const overloaded = anthropic(async () => stream([{ type: "error", error: { type: "overloaded_error", message: "Overloaded" } }], "open"));
    for (const error of await Promise.all([...refused, overloaded])) {
      expect(error.paid).toBeUndefined();
      expect(chargeOf(error)).toBe("nothing");
    }
    const unfinished = await anthropic(async () => new Response(new ReadableStream({ pull() {} }), { status: 500, headers: { "content-type": "application/json" } }), { timeoutMs: 40 });
    expect(unfinished.paid ?? { estimatedCostUsd: 0 }).toMatchObject({ estimatedCostUsd: 0 });
  });

  it("t966: is charged nothing where it was never sent: no connection, no key, or ended first", async () => {
    const unreachable = await anthropic(async () => { throw new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } }); });
    const noKey = await anthropic(unanswered, { key: async () => { throw new Error("no key"); } });
    const keyHeld = await anthropic(unanswered, { key: async () => await new Promise<string>(() => undefined), timeoutMs: 20 });
    expect([unreachable.code, noKey.code, keyHeld.code]).toEqual(["llm.provider_network_error", "llm.provider_secret_unavailable", "llm.provider_timeout"]);
    for (const error of [unreachable, noKey, keyHeld]) expect(chargeOf(error)).toBe("nothing");
  });
});

describe("a DeepSeek call that fails", () => {
  it("t1131 finding 5: is charged what was sent, as measured, and the reply that had arrived, its blank lines aside", async () => {
    const silent = await deepSeek(unanswered, 20);
    const partial = await deepSeek(async () => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(`\n\n\n${"z".repeat(30)}`));
        setTimeout(() => controller.error(new TypeError("terminated")), 5);
      }
    }), { headers: { "content-type": "application/json" } }));
    expect(silent).toMatchObject({ code: "llm.provider_timeout", paid: { inputTokens: BODY_TOKENS, outputTokens: 0, estimatedCostUsd: estimateAutomationStudioDeepSeekCostUsd(BODY_TOKENS, 0, 0, "deepseek-flash", 0) } });
    expect(partial).toMatchObject({ code: "llm.provider_network_error", paid: { inputTokens: BODY_TOKENS, outputTokens: 10, estimatedCostUsd: estimateAutomationStudioDeepSeekCostUsd(BODY_TOKENS, 10, 0, "deepseek-flash", 0) } });
  });

  it("t966: is charged nothing where it was refused or never sent", async () => {
    const refused = await deepSeek(async () => new Response("{}", { status: 503, headers: { "content-type": "application/json" } }));
    const unreachable = await deepSeek(async () => { throw new TypeError("fetch failed", { cause: { code: "ENOTFOUND" } }); });
    for (const error of [refused, unreachable]) {
      expect(error.paid).toBeUndefined();
      expect(chargeOf(error)).toBe("nothing");
    }
  });
});
