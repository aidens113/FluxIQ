// A streamed DeepSeek reply: assembled into the envelope a whole one is (`../stream.ts`), and bounded by how long DeepSeek
// may be silent rather than by how long the reply takes (`../completion.ts`, t1131 finding 5).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { automationStudioDeepSeekCompletion, type DeepSeekCompletionInput } from "../completion.ts";
import { readAutomationStudioDeepSeekStream } from "../stream.ts";

const data = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`;
const chunk = (delta: Record<string, unknown>, finish: string | null = null) => data({ id: "c1", created: 7, model: "deepseek-chat", choices: [{ index: 0, delta, finish_reason: finish }] });
const USAGE = { prompt_tokens: 100, completion_tokens: 30, total_tokens: 130 };
const END = [data({ id: "c1", choices: [], usage: USAGE }), "data: [DONE]\n\n"];
const KEEP_ALIVE = ": keep-alive\n\n";

function response(pieces: readonly string[], gapMs = 0, ended = true, signal?: AbortSignal | null): Response {
  const encoder = new TextEncoder();
  return new Response(new ReadableStream<Uint8Array>({ start: async (controller) => {
    signal?.addEventListener("abort", () => { try { controller.error(new Error("ended")); } catch { /* best-effort: already closed */ } }, { once: true });
    for (const piece of pieces) {
      if (gapMs) await new Promise((resolve) => { setTimeout(resolve, gapMs); });
      if (signal?.aborted) return;
      controller.enqueue(encoder.encode(piece));
    }
    if (ended) controller.close();
  } }), { status: 200, headers: { "content-type": "text/event-stream; charset=utf-8" } });
}

const read = (pieces: readonly string[], maxBytes = 100_000, told = { heard: () => undefined as void, received: (_bytes: number) => undefined as void }) => readAutomationStudioDeepSeekStream(response(pieces), maxBytes, new AbortController().signal, told);

describe("a streamed reply", () => {
  it("is the envelope a whole reply is: its text, its reasoning, its finish and its usage", async () => {
    const heard = vi.fn();
    const received: number[] = [];
    const envelope = await read([KEEP_ALIVE, chunk({ role: "assistant", content: "" }), chunk({ reasoning_content: "hm" }), chunk({ content: "{\"a\":" }), chunk({ content: "1}" }, "stop"), ...END], 100_000, { heard, received: (bytes) => received.push(bytes) });
    expect(envelope).toMatchObject({ id: "c1", model: "deepseek-chat", choices: [{ index: 0, message: { role: "assistant", content: "{\"a\":1}", reasoning_content: "hm" }, finish_reason: "stop" }], usage: USAGE });
    expect(heard.mock.calls.length).toBeGreaterThanOrEqual(1);
    expect(received.at(-1)).toBe(9);
  });

  it("joins a tool call's pieces, and frames split anywhere", async () => {
    const whole = [
      chunk({ tool_calls: [{ index: 0, id: "t1", type: "function", function: { name: "open", arguments: "" } }] }),
      chunk({ tool_calls: [{ index: 0, function: { arguments: "{\"to\":" } }] }),
      chunk({ tool_calls: [{ index: 0, function: { arguments: "\"é\"}" } }] }, "tool_calls"), ...END
    ].join("").replace(/\n/g, "\r\n");
    const bytes = new TextEncoder().encode(whole);
    const body = new ReadableStream<Uint8Array>({ start: (controller) => {
      for (let at = 0; at < bytes.length; at += 7) controller.enqueue(bytes.slice(at, at + 7));
      controller.close();
    } });
    const envelope = await readAutomationStudioDeepSeekStream(new Response(body), 100_000, new AbortController().signal, { heard: () => undefined, received: () => undefined });
    expect(envelope).toMatchObject({ choices: [{ message: { tool_calls: [{ id: "t1", type: "function", function: { name: "open", arguments: "{\"to\":\"é\"}" } }] }, finish_reason: "tool_calls" }], usage: USAGE });
  });

  it.each([
    ["ends before its reply does", [chunk({ content: "{" })], "llm.provider_malformed_response"],
    ["is not events", ["data: {not json\n\n"], "llm.provider_malformed_response"],
    ["holds nothing", [KEEP_ALIVE], "llm.provider_malformed_response"],
    ["ends with an error", [chunk({ content: "{" }), data({ error: { message: "prose of the provider's" } })], "llm.provider_http_error"]
  ])("is refused when it %s, with no prose of it", async (_name, pieces, code) => {
    const failure = await read(pieces).then(() => undefined, (error: unknown) => error);
    expect(failure).toMatchObject({ code });
    expect(String(failure)).not.toContain("prose");
  });

  it("t1131 finding 5: what it holds is bounded, and not the frames it travels in", async () => {
    const small = [...Array.from({ length: 300 }, () => chunk({ content: "x" })), chunk({}, "stop"), ...END];
    expect(small.join("").length).toBeGreaterThan(10_000);
    await expect(read(small, 1_000)).resolves.toMatchObject({ choices: [{ message: { content: "x".repeat(300) } }] });
    await expect(read([chunk({ content: "x".repeat(1_001) }), ...END], 1_000)).rejects.toMatchObject({ code: "llm.provider_response_oversize" });
    await expect(read([`: ${"x".repeat(1_100)}`], 1_000)).rejects.toMatchObject({ code: "llm.provider_response_oversize" });
  });
});

describe("how long DeepSeek may be silent", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }); });
  afterEach(() => { vi.useRealTimers(); });

  const ask = (pieces: readonly string[], gapMs: number, ended: boolean, extra: Partial<DeepSeekCompletionInput<unknown>> = {}) => {
    let asked = 0;
    const work = automationStudioDeepSeekCompletion<unknown>({
      body: "{\"stream\":true}", model: "deepseek-flash", maxResponseBytes: 100_000, timeoutMs: 20_000, requestId: "r", idempotencyKey: "r", taskKind: "evidence_tool_decision",
      now: () => Date.UTC(2026, 8, 30, 2), resolveKey: async () => "test-key", requestShape: () => ({}), screenMessage: (value) => value,
      readEnvelope: (envelope) => ({ response: envelope, usage: { inputTokens: 100, outputTokens: 30, totalTokens: 130, estimatedCostUsd: 0.001 } }),
      fetchImpl: (async (_url: unknown, init?: RequestInit) => {
        asked += 1;
        return response(pieces, gapMs, ended, init?.signal);
      }) as typeof fetch,
      ...extra
    });
    return { asked: () => asked, work };
  };

  async function settled<T>(work: Promise<T>): Promise<T> {
    let over = false;
    void work.then(() => { over = true; }, () => { over = true; });
    for (let moved = 0; moved < 2_000 && !over; moved += 1) await vi.advanceTimersByTimeAsync(1_000);
    return await work;
  }

  it("t1131 finding 5: a reply that keeps arriving is read to its end past the old most a call could take, asked once", async () => {
    const progress = vi.fn();
    const reply = ask([chunk({ content: "{" }), ...Array.from({ length: 8 }, () => KEEP_ALIVE), chunk({ content: "}" }), chunk({}, "stop"), ...END], 15_000, true, { progress });
    await expect(settled(reply.work)).resolves.toMatchObject({ usage: { estimatedCostUsd: 0.001 }, response: { choices: [{ message: { content: "{}" } }] } });
    expect(reply.asked()).toBe(1);
    expect(progress.mock.calls.length).toBeGreaterThanOrEqual(10);
  });

  it("t1131 finding 5: one that falls silent is ended by the silence, and is charged what it was sent and what had arrived", async () => {
    const failure = await settled(ask([chunk({ content: "{\"a\":" }), KEEP_ALIVE], 15_000, false).work.then(() => undefined, (error: unknown) => error));
    expect(failure).toMatchObject({ code: "llm.provider_timeout", retryable: true });
    expect((failure as { paid: { inputTokens: number; outputTokens: number; estimatedCostUsd: number } }).paid.outputTokens).toBeGreaterThan(0);
    expect((failure as { paid: { estimatedCostUsd: number } }).paid.estimatedCostUsd).toBeGreaterThan(0);
  });

  it("t1131 finding 5: a request that stays queued is ended by the silence, however many keep-alives come", async () => {
    const reply = ask(Array.from({ length: 100 }, () => KEEP_ALIVE), 5_000, false);
    const failure = await settled(reply.work.then(() => undefined, (error: unknown) => error));
    expect(failure).toMatchObject({ code: "llm.provider_timeout", retryable: true });
    expect(reply.asked()).toBe(1);
  });

  it("t1131 finding 5: a Stop ends it at once", async () => {
    const stop = new AbortController();
    const reply = ask([chunk({ content: "{" }), ...Array.from({ length: 100 }, () => KEEP_ALIVE)], 5_000, true, { signal: stop.signal });
    const ended = reply.work.then(() => undefined, (error: unknown) => error);
    await vi.advanceTimersByTimeAsync(60_000);
    stop.abort();
    expect(await settled(ended)).toMatchObject({ code: "llm.provider_aborted" });
  });
});
