// Server-Sent Events (SSE) stream assembler for OpenAI-compatible chat completions, including reasoning and tool deltas.

import { normalizeOpenAiCompatibleUsage, type OpenAiCompatibleResponse } from "./response.ts";
import type { OpenAiCompatibleToolCall } from "./request-body.ts";

export type OpenAiCompatibleStreamOptions = {
  maxBytes: number;
  signal?: AbortSignal | undefined;
  onProgress?: (() => void) | undefined;
};

type PartialToolCall = { id: string; name: string; arguments: string };

export async function readOpenAiCompatibleStream(
  providerId: string,
  response: Response,
  options: OpenAiCompatibleStreamOptions
): Promise<OpenAiCompatibleResponse> {
  if (!response.body) {
    throw new Error(`${providerId} returned an empty stream body.`);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: false });
  let buffer = "";
  let totalBytes = 0;
  let text = "";
  let reasoningText = "";
  let finishReason: string | null = null;
  let servedModel: string | null = null;
  let rawUsage: unknown;
  let errorPayload: unknown;
  const toolMap = new Map<number, PartialToolCall>();

  const processEventData = (data: string): void => {
    const trimmed = data.trim();
    if (!trimmed || trimmed === "[DONE]") return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return;
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return;
    const rec = parsed as Record<string, unknown>;
    if (rec.error !== undefined && rec.choices === undefined) {
      errorPayload = rec;
      return;
    }
    if (typeof rec.model === "string" && rec.model) servedModel = rec.model;
    if (rec.usage !== undefined && rec.usage !== null) rawUsage = rec.usage;
    const choices = Array.isArray(rec.choices) ? rec.choices : [];
    const choice = choices[0] && typeof choices[0] === "object" ? choices[0] as Record<string, unknown> : undefined;
    if (!choice) return;
    if (typeof choice.finish_reason === "string" && choice.finish_reason) finishReason = choice.finish_reason;
    const delta = choice.delta && typeof choice.delta === "object" ? choice.delta as Record<string, unknown> : undefined;
    if (!delta) return;
    if (typeof delta.content === "string") text += delta.content;
    if (typeof delta.reasoning_content === "string") reasoningText += delta.reasoning_content;
    else if (typeof delta.reasoning === "string") reasoningText += delta.reasoning;
    if (Array.isArray(delta.tool_calls)) {
      for (const rawTool of delta.tool_calls) {
        if (typeof rawTool !== "object" || rawTool === null) continue;
        const tool = rawTool as Record<string, unknown>;
        const idx = typeof tool.index === "number" && Number.isInteger(tool.index) ? tool.index : 0;
        const existing = toolMap.get(idx) ?? { id: `call_${idx}`, name: "", arguments: "" };
        if (typeof tool.id === "string" && tool.id) existing.id = tool.id;
        const fn = tool.function && typeof tool.function === "object" ? tool.function as Record<string, unknown> : undefined;
        if (fn) {
          if (typeof fn.name === "string") existing.name += fn.name;
          if (typeof fn.arguments === "string") existing.arguments += fn.arguments;
        }
        toolMap.set(idx, existing);
      }
    }
  };

  try {
    for (;;) {
      if (options.signal?.aborted) {
        throw options.signal.reason instanceof Error ? options.signal.reason : new Error(`${providerId} stream aborted.`);
      }
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > options.maxBytes) {
        throw new Error(`${providerId} streamed response exceeded ${options.maxBytes} bytes.`);
      }
      if (value.some((byte) => byte > 0x20)) options.onProgress?.();
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/u);
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (line.startsWith("data:")) {
          processEventData(line.slice(5));
        }
      }
    }
    buffer += decoder.decode();
    if (buffer.trim().startsWith("data:")) {
      processEventData(buffer.trim().slice(5));
    }
  } finally {
    await reader.cancel().catch(/* best-effort: closing finished or aborted SSE stream */ () => undefined);
  }

  if (errorPayload !== undefined) {
    return {
      text: "",
      reasoningText: null,
      toolCalls: [],
      finishReason: null,
      servedModel,
      usage: normalizeOpenAiCompatibleUsage(rawUsage),
      raw: errorPayload
    };
  }

  const toolCalls: OpenAiCompatibleToolCall[] = [...toolMap.entries()]
    .sort(([a], [b]) => a - b)
    .filter(([, call]) => call.name.length > 0)
    .map(([, call]) => ({
      id: call.id,
      type: "function" as const,
      function: { name: call.name, arguments: call.arguments }
    }));

  return {
    text,
    reasoningText: reasoningText.length > 0 ? reasoningText : null,
    toolCalls,
    finishReason,
    servedModel,
    usage: normalizeOpenAiCompatibleUsage(rawUsage),
    raw: { choices: [{ finish_reason: finishReason, message: { content: text, ...(toolCalls.length ? { tool_calls: toolCalls } : {}) } }], model: servedModel, usage: rawUsage }
  };
}
