// How long Anthropic may be silent, and what a reply that keeps arriving costs (t1131 finding 5, `../messages.ts`).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { automationStudioAnthropicMessage, type AutomationStudioAnthropicMessageInput } from "../messages.ts";

beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }); });
afterEach(() => { vi.useRealTimers(); });

const frame = (type: string, value: Record<string, unknown> = {}) => `event: ${type}\ndata: ${JSON.stringify({ type, ...value })}\n\n`;
const START = [
  frame("message_start", { message: { id: "msg_test", type: "message", role: "assistant", model: "claude-sonnet-5-5", content: [], stop_reason: null, usage: { input_tokens: 100, output_tokens: 1 } } }),
  frame("content_block_start", { index: 0, content_block: { type: "text", text: "" } })
];
const text = (piece: string) => frame("content_block_delta", { index: 0, delta: { type: "text_delta", text: piece } });
const END = [
  frame("content_block_stop", { index: 0 }),
  frame("message_delta", { delta: { stop_reason: "end_turn" }, usage: { output_tokens: 30 } }),
  frame("message_stop")
];

/** A reply whose pieces each arrive `gapMs` after the last; with no end, it falls silent after them. */
function streaming(pieces: readonly string[], gapMs: number, ended = true) {
  let asked = 0;
  const fetchImpl = (async (_url: unknown, init?: RequestInit) => {
    asked += 1;
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({ start: async (controller) => {
      init?.signal?.addEventListener("abort", () => { try { controller.error(new Error("ended")); } catch { /* best-effort: already closed */ } }, { once: true });
      for (const piece of pieces) {
        await new Promise((resolve) => { setTimeout(resolve, gapMs); });
        if (init?.signal?.aborted) return;
        controller.enqueue(encoder.encode(piece));
      }
      if (ended) controller.close();
    } });
    return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
  }) as typeof fetch;
  return { fetchImpl, asked: () => asked };
}

function ask(fetchImpl: typeof fetch, extra: Partial<AutomationStudioAnthropicMessageInput<unknown>> = {}) {
  return automationStudioAnthropicMessage<unknown>({
    body: "{}", model: "claude-sonnet-5-5", timeoutMs: 20_000, maxResponseBytes: 100_000, taskKind: "evidence_tool_decision", fetchImpl,
    resolveKey: async () => "test-key", screenMessage: (value) => value, readAnswer: (answer) => JSON.parse(answer) as unknown, ...extra
  });
}

async function settled<T>(work: Promise<T>): Promise<T> {
  let over = false;
  void work.then(() => { over = true; }, () => { over = true; });
  for (let moved = 0; moved < 2_000 && !over; moved += 1) await vi.advanceTimersByTimeAsync(1_000);
  return await work;
}

describe("a message that keeps arriving", () => {
  it("t1131 finding 5: is read to its end past the old most a call could take, and is charged once", async () => {
    const progress = vi.fn();
    const pieces = [...START, ...Array.from({ length: 10 }, () => frame("ping")), text("{\"ok\":"), text("true}"), ...END];
    const reply = streaming(pieces, 15_000);
    const answered = await settled(ask(reply.fetchImpl, { progress }));
    expect(answered.response).toEqual({ ok: true });
    expect(answered.usage).toMatchObject({ inputTokens: 100, outputTokens: 30 });
    expect(reply.asked()).toBe(1);
    // A sign of the reply as it went out, as it was answered, and at each piece, a ping included.
    expect(progress.mock.calls.length).toBeGreaterThanOrEqual(pieces.length);
  });

  it("t1131 finding 5: one that falls silent is ended by the silence, and is charged what it was sent and what had arrived", async () => {
    const failure = await settled(ask(streaming([...START, text("{\"ok\":")], 15_000, false).fetchImpl).then(() => undefined, (error: unknown) => error));
    expect(failure).toMatchObject({ code: "llm.provider_timeout", retryable: true, paid: { inputTokens: 100 } });
    expect((failure as { paid: { estimatedCostUsd: number } }).paid.estimatedCostUsd).toBeGreaterThan(0);
  });

  it("t1131 finding 5: what it holds is still bounded, and not the frames it travels in", async () => {
    const many = [...START, ...Array.from({ length: 400 }, () => text(" ")), text("{\"ok\":true}"), ...END].join("");
    expect(many.length).toBeGreaterThan(20_000);
    await expect(settled(ask(streaming([many], 1).fetchImpl, { maxResponseBytes: 20_000 }))).resolves.toMatchObject({ response: { ok: true } });
    const large = [...START, text("x".repeat(21_000)), ...END].join("");
    await expect(settled(ask(streaming([large], 1).fetchImpl, { maxResponseBytes: 20_000 }).then(() => undefined, (error: unknown) => error))).resolves.toMatchObject({ code: "llm.provider_response_oversize" });
  });

  it("t1131 finding 5: a Stop ends it at once", async () => {
    const stop = new AbortController();
    const asking = ask(streaming([...START, ...Array.from({ length: 100 }, () => frame("ping"))], 5_000).fetchImpl, { signal: stop.signal }).then(() => undefined, (error: unknown) => error);
    await vi.advanceTimersByTimeAsync(60_000);
    stop.abort();
    expect(await settled(asking)).toMatchObject({ code: "llm.provider_aborted" });
  });
});
