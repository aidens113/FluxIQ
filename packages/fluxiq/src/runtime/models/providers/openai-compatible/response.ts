// Response envelope normalization, usage/reasoning-token accounting, and HTTP 200 error-body inspection.

import type { OpenAiCompatibleToolCall } from "./request-body.ts";

export type OpenAiCompatibleUsage = {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cachedInputTokens: number;
  reasoningTokens: number;
  reportedCostUsd: number | null;
};

export type OpenAiCompatibleResponse = {
  text: string;
  reasoningText: string | null;
  toolCalls: OpenAiCompatibleToolCall[];
  finishReason: string | null;
  servedModel: string | null;
  usage: OpenAiCompatibleUsage;
  raw: unknown;
};

function finiteNonNegInt(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.trunc(value) : 0;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

export function normalizeOpenAiCompatibleUsage(rawUsage: unknown): OpenAiCompatibleUsage {
  const usage = asRecord(rawUsage);
  if (!usage) {
    return {
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      cachedInputTokens: 0,
      reasoningTokens: 0,
      reportedCostUsd: null
    };
  }
  const promptTokens = finiteNonNegInt(usage.prompt_tokens ?? usage.input_tokens);
  const completionTokens = finiteNonNegInt(usage.completion_tokens ?? usage.output_tokens);
  const totalRaw = finiteNonNegInt(usage.total_tokens);
  const promptDetails = asRecord(usage.prompt_tokens_details);
  const completionDetails = asRecord(usage.completion_tokens_details);
  const cached = finiteNonNegInt(
    usage.prompt_cache_hit_tokens ?? promptDetails?.cached_tokens ?? usage.cache_read_input_tokens
  );
  const reasoning = finiteNonNegInt(
    completionDetails?.reasoning_tokens ?? usage.reasoning_tokens
  );
  const reportedCostUsd = typeof usage.cost === "number" && Number.isFinite(usage.cost) && usage.cost >= 0
    ? usage.cost
    : null;
  return {
    inputTokens: promptTokens,
    outputTokens: completionTokens,
    totalTokens: totalRaw > 0 ? totalRaw : promptTokens + completionTokens,
    cachedInputTokens: Math.min(cached, promptTokens),
    reasoningTokens: reasoning,
    reportedCostUsd
  };
}

function extractReplyText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const part of content) {
    const rec = asRecord(part);
    if (rec && typeof rec.text === "string") parts.push(rec.text);
  }
  return parts.join("");
}

function extractToolCalls(raw: unknown): OpenAiCompatibleToolCall[] {
  if (!Array.isArray(raw)) return [];
  const out: OpenAiCompatibleToolCall[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = asRecord(raw[i]);
    const fn = asRecord(item?.function);
    if (!item || !fn || typeof fn.name !== "string") continue;
    out.push({
      id: typeof item.id === "string" && item.id ? item.id : `call_${i}`,
      type: "function",
      function: {
        name: fn.name,
        arguments: typeof fn.arguments === "string" ? fn.arguments : JSON.stringify(fn.arguments ?? {})
      }
    });
  }
  return out;
}

export function parseOpenAiCompatibleResponse(providerId: string, json: unknown): OpenAiCompatibleResponse {
  const root = asRecord(json);
  if (!root) {
    throw new Error(`${providerId} returned a non-object response envelope.`);
  }
  const choices = Array.isArray(root.choices) ? root.choices : [];
  const choice = asRecord(choices[0]);
  if (!choice) {
    throw new Error(`${providerId} response has no choices.`);
  }
  const message = asRecord(choice.message) ?? {};
  const text = extractReplyText(message.content);
  const reasoningText = typeof message.reasoning_content === "string" && message.reasoning_content.length > 0
    ? message.reasoning_content
    : typeof message.reasoning === "string" && message.reasoning.length > 0
      ? message.reasoning
      : null;
  const toolCalls = extractToolCalls(message.tool_calls);
  const finishReason = typeof choice.finish_reason === "string" ? choice.finish_reason : null;
  const servedModel = typeof root.model === "string" && root.model ? root.model : null;
  return {
    text,
    reasoningText,
    toolCalls,
    finishReason,
    servedModel,
    usage: normalizeOpenAiCompatibleUsage(root.usage),
    raw: json
  };
}
