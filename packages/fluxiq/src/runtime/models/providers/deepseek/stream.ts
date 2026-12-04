import { AutomationStudioLlmProviderError } from "../../failures/index.ts";
import { isRecord, raceAutomationStudioProviderSignal } from "../../transport/index.ts";
import { automationStudioDeepSeekMalformedReply } from "./response-envelope.ts";

type StreamedCall = { id?: unknown; type?: unknown; function: { name: string; arguments: string } };

/**
 * A streamed reply, assembled into the envelope a whole one is (`./response-envelope.ts`), so one reader reads both.
 *
 * `heard` is told each piece once the reply has begun, a keep-alive included: what a reply still on its way is known by.
 * The keep-alives before it say only that the request is queued, and one that is never begun would hold the call for ever (t613).
 * `received` is told how many bytes of the model's own output have arrived: what a call that fails part-way is charged by.
 *
 * `maxBytes` bounds what is held -- the reply itself, and one unfinished line -- and not the frames it travels in, which
 * are many times its size and are let go as they are read.
 */
export async function readAutomationStudioDeepSeekStream(response: Response, maxBytes: number, signal: AbortSignal, told: { heard(): void; received(outputBytes: number): void }): Promise<Record<string, unknown>> {
  if (!response.body) throw incomplete();
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const cancel = (): void => { void reader.cancel(signal.reason).catch(/* best-effort: the call has already ended */ () => undefined); };
  let pending = "";
  let outputBytes = 0;
  let head: Record<string, unknown> | undefined;
  let usage: unknown;
  let content = "";
  let reasoning = "";
  let finishReason: unknown;
  let done = false;
  const calls: StreamedCall[] = [];
  const piece = (value: unknown): string => {
    if (value === undefined || value === null) return "";
    if (typeof value !== "string") throw incomplete();
    outputBytes += Buffer.byteLength(value, "utf8");
    if (outputBytes > maxBytes) throw oversize();
    return value;
  };
  const toolCall = (value: unknown): void => {
    if (!isRecord(value) || !Number.isInteger(value.index) || (value.index as number) < 0 || (value.index as number) > calls.length) throw incomplete();
    const call = calls[value.index as number] ??= { function: { name: "", arguments: "" } };
    if (value.id !== undefined) call.id = value.id;
    if (value.type !== undefined) call.type = value.type;
    if (!isRecord(value.function)) return;
    call.function.name += piece(value.function.name);
    call.function.arguments += piece(value.function.arguments);
  };
  const line = (text: string): void => {
    if (!text.startsWith("data:")) return;
    const data = text.slice(5).trim();
    if (!data) return;
    if (data === "[DONE]") {
      done = true;
      return;
    }
    let value: unknown;
    try {
      value = JSON.parse(data);
    } catch {
      throw incomplete();
    }
    if (!isRecord(value)) throw incomplete();
    // Prose is never attached to a stream failure, which could quote input.
    if (value.error !== undefined && value.error !== null) throw new AutomationStudioLlmProviderError("llm.provider_http_error", "DeepSeek ended the reply with an error.", true, 500);
    if (isRecord(value.usage)) usage = value.usage;
    if (!Array.isArray(value.choices) || value.choices.length > 1) throw incomplete();
    head ??= { id: value.id, object: "chat.completion", created: value.created, model: value.model };
    const choice: unknown = value.choices[0];
    if (choice === undefined) return;
    if (!isRecord(choice) || choice.index !== undefined && choice.index !== 0) throw incomplete();
    if (isRecord(choice.delta)) {
      content += piece(choice.delta.content);
      reasoning += piece(choice.delta.reasoning_content);
      if (Array.isArray(choice.delta.tool_calls)) for (const call of choice.delta.tool_calls) toolCall(call);
    }
    if (choice.finish_reason !== undefined && choice.finish_reason !== null) finishReason = choice.finish_reason;
    told.received(outputBytes);
  };
  try {
    while (!done) {
      const next = await raceAutomationStudioProviderSignal(reader.read(), signal, cancel);
      if (next.done) break;
      pending += decoded(decoder, next.value);
      let split: number;
      while (!done && (split = pending.indexOf("\n")) >= 0) {
        const text = pending.slice(0, split).replace(/\r$/u, "");
        pending = pending.slice(split + 1);
        line(text);
      }
      if (head || done || pending.startsWith("data:")) told.heard();
      if (pending.length > maxBytes) throw oversize();
    }
    if (!done && pending.trim()) line(pending.trim());
    if (!head || finishReason === undefined) throw incomplete();
    const message = { role: "assistant", content, ...(reasoning ? { reasoning_content: reasoning } : {}), ...(calls.length ? { tool_calls: calls } : {}) };
    return { ...head, choices: [{ index: 0, message, finish_reason: finishReason }], ...(usage === undefined ? {} : { usage }) };
  } finally {
    void reader.cancel().catch(/* best-effort: the stream outcome is already known */ () => undefined);
    reader.releaseLock();
  }
}

function decoded(decoder: TextDecoder, bytes: Uint8Array): string {
  try {
    return decoder.decode(bytes, { stream: true });
  } catch {
    throw incomplete();
  }
}

/** A stream that ended before its reply did, or was not one. */
function incomplete(): AutomationStudioLlmProviderError {
  return automationStudioDeepSeekMalformedReply({ case: "envelope_shape" }, "DeepSeek returned an incomplete or invalid event stream.");
}

function oversize(): AutomationStudioLlmProviderError {
  return new AutomationStudioLlmProviderError("llm.provider_response_oversize", "Provider response exceeded the configured byte limit.");
}
