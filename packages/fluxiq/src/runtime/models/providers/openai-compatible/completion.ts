// HTTP transport for OpenAI-compatible chat completions (JSON + SSE), with secret leak checking and bounded reads.

import type { ModelAuthStyle } from "@fluxiq/contracts/platform";
import type { ProviderCatalogEntry } from "../../catalog/index.ts";
import {
  buildOpenAiCompatibleBody,
  buildOpenAiCompatibleChatUrl,
  buildOpenAiCompatibleHeaders,
  type OpenAiCompatibleBodyInput
} from "./request-body.ts";
import { parseOpenAiCompatibleResponse, type OpenAiCompatibleResponse } from "./response.ts";
import { readOpenAiCompatibleStream } from "./stream.ts";

const DEFAULT_MAX_RESPONSE_BYTES = 16 * 1024 * 1024;
const EVENT_STREAM_RE = /^text\/event-stream(?:\s*;|$)/iu;

export type OpenAiCompatibleCompletionInput = OpenAiCompatibleBodyInput & {
  provider: ProviderCatalogEntry;
  apiKey?: string | null | undefined;
  auth?: ModelAuthStyle | undefined;
  baseUrl?: string | null | undefined;
  accountId?: string | null | undefined;
  customHeaders?: Readonly<Record<string, string>> | undefined;
  timeoutMs: number;
  maxResponseBytes?: number | undefined;
  requestId?: string | undefined;
  fetchImpl?: typeof fetch | undefined;
  signal?: AbortSignal | undefined;
  onProgress?: (() => void) | undefined;
};

export type OpenAiCompatibleHttpResult =
  | { ok: true; status: number; headers: Headers; response: OpenAiCompatibleResponse; latencyMs: number }
  | { ok: false; status: number; headers: Headers; bodyText: string; latencyMs: number };

export async function executeOpenAiCompatibleCompletion(
  input: OpenAiCompatibleCompletionInput
): Promise<OpenAiCompatibleHttpResult> {
  const fetchFn = input.fetchImpl ?? fetch;
  const maxBytes = input.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
  const url = buildOpenAiCompatibleChatUrl(input.provider, {
    baseUrl: input.baseUrl,
    accountId: input.accountId
  });
  const bodyObj = buildOpenAiCompatibleBody(input.provider, input);
  const body = JSON.stringify(bodyObj);

  const trimmedKey = input.apiKey?.trim();
  if (trimmedKey && trimmedKey.length >= 6 && body.includes(trimmedKey)) {
    throw new Error(`Outbound request for provider "${input.provider.id}" contains the configured API key.`);
  }

  const headers = buildOpenAiCompatibleHeaders(input.provider, {
    apiKey: trimmedKey,
    auth: input.auth,
    customHeaders: input.customHeaders,
    requestId: input.requestId,
    acceptStream: input.stream === true
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException("Request timed out", "TimeoutError")), input.timeoutMs);
  const parentAbort = () => controller.abort(input.signal?.reason);
  if (input.signal?.aborted) parentAbort();
  else input.signal?.addEventListener("abort", parentAbort, { once: true });

  const startedAt = Date.now();
  try {
    const res = await fetchFn(url, {
      method: "POST",
      headers,
      body,
      redirect: "manual",
      signal: controller.signal
    });
    const latencyMs = Math.max(0, Date.now() - startedAt);
    if (res.redirected || (res.status >= 300 && res.status < 400)) {
      void res.body?.cancel().catch(/* best-effort: discarding unused redirect response body */ () => undefined);
      return {
        ok: false,
        status: res.status || 302,
        headers: res.headers,
        bodyText: `${input.provider.id} redirected unexpectedly.`,
        latencyMs
      };
    }
    if (!res.ok) {
      const bodyText = await readBoundedText(res, Math.min(maxBytes, 256 * 1024));
      return { ok: false, status: res.status, headers: res.headers, bodyText, latencyMs };
    }
    const contentType = res.headers.get("content-type") ?? "";
    if (EVENT_STREAM_RE.test(contentType)) {
      const streamed = await readOpenAiCompatibleStream(input.provider.id, res, {
        maxBytes,
        signal: controller.signal,
        onProgress: input.onProgress
      });
      const streamRec = typeof streamed.raw === "object" && streamed.raw !== null && !Array.isArray(streamed.raw)
        ? streamed.raw as Record<string, unknown>
        : undefined;
      if (streamRec && streamRec.choices === undefined && streamRec.error !== undefined) {
        return { ok: false, status: res.status, headers: res.headers, bodyText: JSON.stringify(streamed.raw), latencyMs: Math.max(0, Date.now() - startedAt) };
      }
      return { ok: true, status: res.status, headers: res.headers, response: streamed, latencyMs: Math.max(0, Date.now() - startedAt) };
    }
    const text = await readBoundedText(res, maxBytes);
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return {
        ok: false,
        status: res.status,
        headers: res.headers,
        bodyText: `${input.provider.id} returned invalid JSON.`,
        latencyMs: Math.max(0, Date.now() - startedAt)
      };
    }
    // Return raw HTTP 200 JSON carrying an error envelope so the router can classify it cleanly.
    const asRec = typeof json === "object" && json !== null && !Array.isArray(json)
      ? json as Record<string, unknown>
      : undefined;
    if (asRec && asRec.choices === undefined && (asRec.error !== undefined || asRec.success === false)) {
      return { ok: false, status: res.status, headers: res.headers, bodyText: text, latencyMs: Math.max(0, Date.now() - startedAt) };
    }
    const parsed = parseOpenAiCompatibleResponse(input.provider.id, json);
    return { ok: true, status: res.status, headers: res.headers, response: parsed, latencyMs: Math.max(0, Date.now() - startedAt) };
  } finally {
    clearTimeout(timer);
    input.signal?.removeEventListener("abort", parentAbort);
  }
}

async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) throw new Error(`Provider response exceeded ${maxBytes} bytes.`);
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(/* best-effort: closing finished or aborted response body */ () => undefined);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(merged);
}
