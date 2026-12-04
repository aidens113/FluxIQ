import { AutomationStudioLlmProviderError } from "../../failures/index.ts";
import { raceAutomationStudioProviderSignal } from "../../transport/index.ts";
import { isRecord } from "../../transport/index.ts";

export type AutomationStudioAnthropicStreamReply = { envelope: Record<string, unknown>; raw: Uint8Array };

/**
 * SSE assembly, bounded in what it holds: the message, and one unfinished frame. The frames it travels in are many times its
 * size, and are kept, for the caller's record, only while they are within the same bound; past it `raw` is the message itself. Delta usage is cumulative, and a message_stop is mandatory. `progress` is told, as each event is
 * read, the message so far and how many bytes of the model's own output have arrived: what a call that fails part-way is
 * charged by. `heard` is told every piece once the message has begun, a ping included: what a reply still on its way is known by.
 */
export async function readAutomationStudioAnthropicStream(response: Response, maxBytes: number, signal: AbortSignal, progress: (envelope: Record<string, unknown>, outputBytes: number) => void, heard: () => void): Promise<AutomationStudioAnthropicStreamReply> {
  if (Number(response.headers.get("content-length")) > maxBytes) throw oversize();
  if (!response.body) throw malformed();
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const chunks: Uint8Array[] = [];
  let total = 0;
  let pending = "";
  let outputBytes = 0;
  let held = 0;
  const hold = (bytes: number): void => {
    held += bytes;
    if (held > maxBytes) throw oversize();
  };
  let envelope: Record<string, unknown> | undefined;
  let stopped = false;
  const blocks: Array<Record<string, unknown>> = [];
  const active = new Set<number>();
  const toolInputs = new Map<number, string>();
  const holding = (piece: string): number => {
    const bytes = Buffer.byteLength(piece, "utf8");
    hold(bytes);
    return bytes;
  };
  const cancel = () => { void reader.cancel(signal.reason).catch(/* best-effort: the call has already ended */ () => undefined); };
  const event = (frame: string) => {
    const data = frame.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trimStart()).join("\n");
    if (!data) return;
    let value: unknown;
    try { value = JSON.parse(data); } catch { throw malformed(); }
    if (!isRecord(value) || typeof value.type !== "string") throw malformed();
    if (value.type === "ping") return;
    if (value.type !== "content_block_delta") hold(Buffer.byteLength(data, "utf8"));
    if (value.type === "error") {
      const type = isRecord(value.error) ? value.error.type : undefined;
      // Prose is never attached to a stream failure, which could quote input.
      const retry = type === "overloaded_error" || type === "api_error" || type === "rate_limit_error";
      throw new AutomationStudioLlmProviderError(type === "rate_limit_error" ? "llm.provider_rate_limited" : "llm.provider_http_error", "Anthropic ended the message stream with an error.", retry, type === "overloaded_error" ? 529 : type === "rate_limit_error" ? 429 : 500);
    }
    if (value.type === "message_start") {
      if (envelope || !isRecord(value.message) || !Array.isArray(value.message.content) || value.message.content.length) throw malformed();
      envelope = { ...value.message, content: blocks };
    } else if (value.type === "content_block_start") {
      if (!envelope || !Number.isInteger(value.index) || value.index !== blocks.length || !isRecord(value.content_block)) throw malformed();
      blocks.push({ ...value.content_block });
      active.add(value.index as number);
    } else if (value.type === "content_block_delta") {
      if (!Number.isInteger(value.index) || !active.has(value.index as number) || !isRecord(value.delta)) throw malformed();
      const block = blocks[value.index as number]!;
      for (const piece of [value.delta.text, value.delta.partial_json, value.delta.thinking]) if (typeof piece === "string") outputBytes += holding(piece);
      if (typeof value.delta.signature === "string") holding(value.delta.signature);
      if (value.delta.type === "text_delta") {
        if (block.type !== "text" || typeof value.delta.text !== "string") throw malformed();
        block.text = String(block.text ?? "") + value.delta.text;
      } else if (value.delta.type === "input_json_delta") {
        // A tool call's input arrives as JSON text in pieces (D12): joined here and parsed when its block stops.
        if (block.type !== "tool_use" || typeof value.delta.partial_json !== "string") throw malformed();
        toolInputs.set(value.index as number, (toolInputs.get(value.index as number) ?? "") + value.delta.partial_json);
      } else if (block.type === "thinking" && value.delta.type === "thinking_delta" && typeof value.delta.thinking === "string") {
        block.thinking = String(block.thinking ?? "") + value.delta.thinking;
      } else if (block.type === "thinking" && value.delta.type === "signature_delta" && typeof value.delta.signature === "string") {
        block.signature = String(block.signature ?? "") + value.delta.signature;
      }
      // Thinking and its signature stay on their block, whole, only so a turn that must go back to the model can go back
      // unchanged (t1065: a judge's call answered in its own conversation, `./continuation.ts`). They never become the answer.
    } else if (value.type === "content_block_stop") {
      if (!Number.isInteger(value.index) || !active.delete(value.index as number)) throw malformed();
      const input = toolInputs.get(value.index as number);
      if (input !== undefined && input.trim()) toolInput(blocks[value.index as number]!, input);
    } else if (value.type === "message_delta") {
      if (!envelope || !isRecord(value.delta)) throw malformed();
      Object.assign(envelope, value.delta);
      if (isRecord(value.usage)) envelope.usage = { ...(isRecord(envelope.usage) ? envelope.usage : {}), ...value.usage };
    } else if (value.type === "message_stop") {
      if (!envelope || active.size || !envelope.stop_reason) throw malformed();
      stopped = true;
    }
    if (envelope) progress(envelope, outputBytes);
  };
  try {
    while (!stopped) {
      const next = await raceAutomationStudioProviderSignal(reader.read(), signal, cancel);
      if (next.done) break;
      total += next.value.byteLength;
      if (total <= maxBytes) chunks.push(next.value);
      else chunks.length = 0;
      // Normalize CRLF before frame splitting, including a CR split over chunks.
      try { pending += decoder.decode(next.value, { stream: true }); } catch { throw malformed(); }
      pending = pending.replace(/\r\n/g, "\n");
      let split: number;
      while ((split = pending.indexOf("\n\n")) >= 0) {
        const frame = pending.slice(0, split);
        pending = pending.slice(split + 2);
        if (stopped && frame.trim()) throw malformed();
        event(frame);
      }
      if (envelope) heard();
      if (pending.length > maxBytes) throw oversize();
    }
    try { pending += decoder.decode(); } catch { throw malformed(); }
    if (!stopped && pending.trim()) event(pending);
    if (!stopped || !envelope) throw malformed();
    if (total > maxBytes) return { envelope, raw: new TextEncoder().encode(JSON.stringify(envelope)) };
    const raw = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      raw.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { envelope, raw };
  } finally {
    void reader.cancel().catch(/* best-effort: the stream outcome is already known */ () => undefined);
    reader.releaseLock();
  }
}

/**
 * A tool call's joined input, parsed onto its block. Input that does not parse is not the stream's fault -- the call
 * still arrived, and was paid for -- so the block keeps no input and says so (`input_unreadable`), for the reader to
 * refuse with its account (`./messages.ts`).
 */
function toolInput(block: Record<string, unknown>, text: string): void {
  try {
    block.input = JSON.parse(text) as unknown;
  } catch {
    block.input = undefined;
    block.input_unreadable = true;
  }
}

function malformed(): AutomationStudioLlmProviderError {
  return new AutomationStudioLlmProviderError("llm.provider_malformed_response", "Anthropic returned an incomplete or invalid event stream.");
}
function oversize(): AutomationStudioLlmProviderError {
  return new AutomationStudioLlmProviderError("llm.provider_response_oversize", "Anthropic response exceeded the configured byte limit.");
}
