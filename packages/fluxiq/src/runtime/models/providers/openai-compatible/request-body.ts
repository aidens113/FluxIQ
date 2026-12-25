// Request builder, URL expansion, and auth/custom header assembly for OpenAI-compatible providers.

import type { ModelAuthStyle } from "@fluxiq/contracts/platform";
import {
  resolveProviderCatalogUrl,
  type ProviderCatalogEntry
} from "../../catalog/index.ts";

export type OpenAiCompatibleContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string; detail?: string } };

export type OpenAiCompatibleToolCall = {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
};

export type OpenAiCompatibleMessage = {
  role: "system" | "developer" | "user" | "assistant" | "tool";
  content: string | OpenAiCompatibleContentPart[] | null;
  name?: string | undefined;
  tool_call_id?: string | undefined;
  tool_calls?: OpenAiCompatibleToolCall[] | undefined;
};

export type OpenAiCompatibleToolDefinition = {
  type: "function";
  function: {
    name: string;
    description?: string | undefined;
    parameters?: Record<string, unknown> | undefined;
  };
};

export type OpenAiCompatibleBodyInput = {
  model: string;
  messages: readonly OpenAiCompatibleMessage[];
  system?: string | undefined;
  maxTokens?: number | undefined;
  temperature?: number | undefined;
  stream?: boolean | undefined;
  tools?: readonly OpenAiCompatibleToolDefinition[] | undefined;
  toolChoice?: "auto" | "none" | "required" | { type: "function"; function: { name: string } } | undefined;
  responseFormat?: Record<string, unknown> | undefined;
  reasoningEffort?: "low" | "medium" | "high" | undefined;
  cacheKey?: string | undefined;
  params?: Readonly<Record<string, unknown>> | undefined;
};

const PASS_THROUGH_PARAMS: ReadonlySet<string> = new Set([
  "seed",
  "top_p",
  "stop",
  "presence_penalty",
  "frequency_penalty",
  "parallel_tool_calls",
  "logprobs",
  "top_logprobs",
  "logit_bias",
  "user"
]);

function normalizeMessages(
  entry: ProviderCatalogEntry,
  messages: readonly OpenAiCompatibleMessage[],
  system?: string
): Array<Record<string, unknown>> {
  const combined: OpenAiCompatibleMessage[] = [];
  if (system && system.trim()) {
    combined.push({ role: "system", content: system });
  }
  for (const msg of messages) {
    combined.push(msg);
  }

  const out: Array<Record<string, unknown>> = [];
  let pendingSystemPrefix: string[] = [];

  for (const raw of combined) {
    if (entry.imagesBase64Only && Array.isArray(raw.content)) {
      const hasRemote = raw.content.some(
        (part) => part.type === "image_url" && !part.image_url.url.startsWith("data:")
      );
      if (hasRemote) {
        throw new Error(`Provider "${entry.id}" accepts only inline base64 (data:) image URLs.`);
      }
    }

    if (raw.role === "system") {
      if (entry.systemRoleMode === "developer") {
        out.push({ role: "developer", content: raw.content ?? "" });
        continue;
      }
      if (entry.systemRoleMode === "user_prefix") {
        if (typeof raw.content === "string" && raw.content.trim()) {
          pendingSystemPrefix.push(raw.content.trim());
        }
        continue;
      }
    }

    let content = raw.content;
    if (pendingSystemPrefix.length > 0 && raw.role === "user") {
      const prefix = pendingSystemPrefix.join("\n\n");
      pendingSystemPrefix = [];
      if (typeof content === "string") {
        content = `${prefix}\n\n${content}`;
      } else if (Array.isArray(content)) {
        content = [{ type: "text", text: prefix }, ...content];
      } else {
        content = prefix;
      }
    }

    const mapped: Record<string, unknown> = { role: raw.role, content };
    if (!entry.stripMessageName && raw.name !== undefined) mapped.name = raw.name;
    if (raw.tool_call_id !== undefined) mapped.tool_call_id = raw.tool_call_id;
    if (raw.tool_calls && raw.tool_calls.length > 0) mapped.tool_calls = raw.tool_calls;
    out.push(mapped);
  }

  if (pendingSystemPrefix.length > 0) {
    out.unshift({ role: "user", content: pendingSystemPrefix.join("\n\n") });
  }
  return out;
}

export function buildOpenAiCompatibleBody(
  entry: ProviderCatalogEntry,
  input: OpenAiCompatibleBodyInput
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: input.model,
    messages: normalizeMessages(entry, input.messages, input.system),
    stream: input.stream === true
  };

  if (input.maxTokens !== undefined && Number.isFinite(input.maxTokens) && input.maxTokens > 0) {
    body[entry.tokenLimitParam] = Math.trunc(input.maxTokens);
  }

  if (input.temperature !== undefined && Number.isFinite(input.temperature)) {
    body.temperature = entry.temperatureMax !== null
      ? Math.min(input.temperature, entry.temperatureMax)
      : input.temperature;
  }

  const hasTools = Boolean(input.tools && input.tools.length > 0);
  if (hasTools) {
    body.tools = input.tools;
    if (input.toolChoice !== undefined) {
      if (typeof input.toolChoice === "object") {
        body.tool_choice = entry.toolChoice.required !== null ? input.toolChoice : entry.toolChoice.auto ?? undefined;
      } else {
        const mapped = entry.toolChoice[input.toolChoice];
        if (mapped !== null) body.tool_choice = mapped;
      }
    } else if (entry.toolChoice.auto !== null) {
      body.tool_choice = entry.toolChoice.auto;
    }
  }

  if (input.responseFormat && (!hasTools || entry.structuredOutputWithTools)) {
    body.response_format = input.responseFormat;
  }

  if (input.reasoningEffort && entry.supportsReasoningTokens) {
    body.reasoning_effort = input.reasoningEffort;
  }

  if (input.params) {
    const unsupported = new Set(entry.unsupportedParams);
    for (const [key, value] of Object.entries(input.params)) {
      if (value === undefined || !PASS_THROUGH_PARAMS.has(key) || unsupported.has(key)) continue;
      if (key === "parallel_tool_calls" && !hasTools) continue;
      body[entry.renameParams[key] ?? key] = value;
    }
  }

  if (entry.promptCache === "prompt_cache_key" && input.cacheKey) {
    body.prompt_cache_key = input.cacheKey;
  }

  for (const [key, value] of Object.entries(entry.bodyExtras)) {
    if (body[key] === undefined) body[key] = value;
  }

  if (body.tool_choice === undefined) delete body.tool_choice;
  return body;
}

export function buildOpenAiCompatibleChatUrl(
  entry: ProviderCatalogEntry,
  overrides?: { baseUrl?: string | null | undefined; accountId?: string | null | undefined }
): string {
  const path = entry.chatPath.startsWith("/") ? entry.chatPath : `/${entry.chatPath}`;
  return resolveProviderCatalogUrl(`{base}${path}`, entry, overrides);
}

export function buildOpenAiCompatibleHeaders(
  entry: ProviderCatalogEntry,
  options: {
    apiKey?: string | null | undefined;
    auth?: ModelAuthStyle | undefined;
    customHeaders?: Readonly<Record<string, string>> | undefined;
    requestId?: string | undefined;
    acceptStream?: boolean | undefined;
  }
): Record<string, string> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: options.acceptStream ? "text/event-stream, application/json" : "application/json",
    ...entry.extraHeaders,
    ...(options.customHeaders ?? {})
  };
  const auth = options.auth ?? entry.auth;
  const key = options.apiKey?.trim() || null;
  if (auth !== "none") {
    if (!key) {
      if (entry.keyPolicy === "required") {
        throw new Error(`Provider "${entry.id}" requires an API key.`);
      }
    } else if (auth === "bearer") {
      headers.authorization = `Bearer ${key}`;
    } else if (auth === "x-api-key") {
      headers["x-api-key"] = key;
    } else if (auth === "x-goog-api-key") {
      headers["x-goog-api-key"] = key;
    }
  }
  if (options.requestId) headers["x-request-id"] = options.requestId;
  return headers;
}
