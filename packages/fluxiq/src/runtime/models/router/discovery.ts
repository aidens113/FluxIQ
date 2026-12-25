// Live model discovery with per-provider envelope parsers, pagination, fallback URLs, and secret masking.

import type {
  DiscoveredModelEntry,
  ModelAuthStyle,
  ModelDiscoveryResult,
  ModelListShape
} from "@fluxiq/contracts/platform";
import {
  resolveProviderCatalogUrl,
  type ProviderCatalogEntry
} from "../catalog/index.ts";
import { classifyProviderError, maskSecrets, ModelRouterProviderError } from "./errors.ts";

export const DISCOVERY_TIMEOUT_MS = 30_000;
const DISCOVERY_MAX_PAGES = 50;
const NON_CHAT_TYPES = new Set(["embedding", "embeddings", "image", "audio", "moderation", "rerank", "transcribe", "tts"]);
const NON_CHAT_ID_RE = /(?:^|[-_/.])(?:embed|embedding|whisper|tts|dall-e|moderation|rerank|transcribe|imagen|veo|lyria|aqa|bison|gecko|robotics|native-audio|image|live|genie)(?:[-_/.]|$)|text-embedding|image-generation|preview-tts|nano-banana|computer-use|deep-research/iu;
const NON_CHAT_TEXT_RE = /embed|image|audio|speech|tts|asr|rerank|classif|moderation|transcri|text-to-|-to-image|fill-mask/iu;

export type ParsedDiscoveryPage = {
  models: DiscoveredModelEntry[];
  excludedCount: number;
  nextQuery: Record<string, string> | null;
};

function asRec(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function posInt(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : undefined;
}

function isFreePrice(pricing: unknown): boolean | undefined {
  const p = asRec(pricing);
  if (!p) return undefined;
  const nums: number[] = [];
  for (const key of ["input", "output", "prompt", "completion"]) {
    const v = p[key];
    if (v === undefined) continue;
    const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : Number.NaN;
    if (!Number.isFinite(n)) return undefined;
    nums.push(n);
  }
  if (nums.length === 0) return undefined;
  return nums.every((n) => n === 0);
}

/** Parses one response page for any supported provider model-list shape. */
export function parseModelListPage(shape: ModelListShape, body: unknown): ParsedDiscoveryPage {
  const models: DiscoveredModelEntry[] = [];
  let excludedCount = 0;

  if (shape === "ollama_tags") {
    const root = asRec(body);
    if (!root || !Array.isArray(root.models)) throw new Error("unexpected ollama_tags model-list shape");
    for (const raw of root.models) {
      const it = asRec(raw);
      if (!it || typeof it.name !== "string" || !it.name.trim()) {
        excludedCount += 1;
        continue;
      }
      models.push({ id: it.name.trim(), freeTier: true });
    }
    return { models, excludedCount, nextQuery: null };
  }

  if (shape === "lmstudio_native") {
    const root = asRec(body);
    if (!root || !Array.isArray(root.models)) throw new Error("unexpected lmstudio_native model-list shape");
    for (const raw of root.models) {
      const it = asRec(raw);
      if (!it || typeof it.key !== "string" || !it.key.trim()) {
        excludedCount += 1;
        continue;
      }
      if (typeof it.type === "string" && it.type !== "llm") {
        excludedCount += 1;
        continue;
      }
      const caps = asRec(it.capabilities);
      models.push({
        id: it.key.trim(),
        ...(typeof it.display_name === "string" && it.display_name ? { displayName: it.display_name } : {}),
        ...(posInt(it.max_context_length) ? { contextWindow: posInt(it.max_context_length) } : {}),
        ...(typeof caps?.trained_for_tool_use === "boolean" ? { supportsTools: caps.trained_for_tool_use } : {}),
        freeTier: true
      });
    }
    return { models, excludedCount, nextQuery: null };
  }

  if (shape === "deepinfra_list") {
    if (!Array.isArray(body)) throw new Error("unexpected deepinfra_list model-list shape");
    for (const raw of body) {
      const it = asRec(raw);
      if (!it || typeof it.model_name !== "string" || !it.model_name.trim()) {
        excludedCount += 1;
        continue;
      }
      if (typeof it.type === "string" && NON_CHAT_TEXT_RE.test(it.type)) {
        excludedCount += 1;
        continue;
      }
      const freeTier = isFreePrice(it.pricing);
      models.push({
        id: it.model_name.trim(),
        ...(posInt(it.max_tokens) ? { contextWindow: posInt(it.max_tokens) } : {}),
        ...(freeTier !== undefined ? { freeTier } : {})
      });
    }
    return { models, excludedCount, nextQuery: null };
  }

  if (shape === "google_native") {
    const root = asRec(body);
    if (!root || (root.models !== undefined && !Array.isArray(root.models))) {
      throw new Error("unexpected google_native model-list shape");
    }
    for (const raw of (root.models as unknown[] | undefined) ?? []) {
      const it = asRec(raw);
      if (!it || typeof it.name !== "string" || !it.name.trim()) {
        excludedCount += 1;
        continue;
      }
      const methods = Array.isArray(it.supportedGenerationMethods) ? it.supportedGenerationMethods : null;
      if (methods && !methods.includes("generateContent")) {
        excludedCount += 1;
        continue;
      }
      const id = it.name.replace(/^models\//u, "").trim();
      if (!id || NON_CHAT_ID_RE.test(id)) {
        excludedCount += 1;
        continue;
      }
      models.push({
        id,
        ...(typeof it.displayName === "string" && it.displayName ? { displayName: it.displayName } : {}),
        ...(posInt(it.inputTokenLimit) ? { contextWindow: posInt(it.inputTokenLimit) } : {}),
        ...(posInt(it.outputTokenLimit) ? { maxOutputTokens: posInt(it.outputTokenLimit) } : {})
      });
    }
    const nextToken = typeof root.nextPageToken === "string" && root.nextPageToken.trim() ? root.nextPageToken.trim() : null;
    return { models, excludedCount, nextQuery: nextToken ? { pageToken: nextToken } : null };
  }

  if (shape === "cohere") {
    const root = asRec(body);
    if (!root || !Array.isArray(root.models)) throw new Error("unexpected cohere model-list shape");
    for (const raw of root.models) {
      const it = asRec(raw);
      if (!it || typeof it.name !== "string" || !it.name.trim()) {
        excludedCount += 1;
        continue;
      }
      const features = Array.isArray(it.features) ? it.features : [];
      models.push({
        id: it.name.trim(),
        ...(posInt(it.context_length) ? { contextWindow: posInt(it.context_length) } : {}),
        ...(features.includes("tools") ? { supportsTools: true } : {})
      });
    }
    const nextToken = typeof root.next_page_token === "string" && root.next_page_token.trim() ? root.next_page_token.trim() : null;
    return { models, excludedCount, nextQuery: nextToken ? { page_token: nextToken } : null };
  }

  if (shape === "cloudflare_search") {
    const root = asRec(body);
    if (!root || !Array.isArray(root.result)) throw new Error("unexpected cloudflare_search model-list shape");
    for (const raw of root.result) {
      const it = asRec(raw);
      const id = typeof it?.name === "string" && it.name.startsWith("@cf/") ? it.name : typeof it?.id === "string" ? it.id : "";
      if (!id) {
        excludedCount += 1;
        continue;
      }
      const task = asRec(it?.task);
      if (typeof task?.name === "string" && NON_CHAT_TEXT_RE.test(task.name)) {
        excludedCount += 1;
        continue;
      }
      models.push({
        id,
        ...(typeof it?.description === "string" && it.description ? { displayName: it.name as string | undefined } : {})
      });
    }
    const info = asRec(root.result_info);
    const page = posInt(info?.page);
    const perPage = posInt(info?.per_page);
    const total = typeof info?.total_count === "number" && info.total_count >= 0 ? info.total_count : undefined;
    const hasMore = page !== undefined && perPage !== undefined && total !== undefined && page * perPage < total;
    return { models, excludedCount, nextQuery: hasMore ? { page: String(page + 1) } : null };
  }

  if (shape === "anthropic") {
    const root = asRec(body);
    if (!root || !Array.isArray(root.data)) throw new Error("unexpected anthropic model-list shape");
    for (const raw of root.data) {
      const it = asRec(raw);
      if (!it || typeof it.id !== "string" || !it.id.trim()) {
        excludedCount += 1;
        continue;
      }
      if (it.lifecycle === "retired") {
        excludedCount += 1;
        continue;
      }
      models.push({
        id: it.id.trim(),
        ...(typeof it.display_name === "string" && it.display_name ? { displayName: it.display_name } : {}),
        ...(posInt(it.max_input_tokens) ? { contextWindow: posInt(it.max_input_tokens) } : {}),
        ...(posInt(it.max_tokens) ? { maxOutputTokens: posInt(it.max_tokens) } : {})
      });
    }
    const lastId = typeof root.last_id === "string" && root.last_id.trim() ? root.last_id.trim() : null;
    return { models, excludedCount, nextQuery: root.has_more === true && lastId ? { after_id: lastId } : null };
  }

  // `openai` and `openrouter` envelopes: `{ data: [...] }` or bare array.
  const data = Array.isArray(body) ? body : asRec(body)?.data;
  if (!Array.isArray(data)) throw new Error(`unexpected ${shape} model-list shape`);
  for (const raw of data) {
    const it = asRec(raw);
    if (!it || typeof it.id !== "string" || !it.id.trim()) {
      excludedCount += 1;
      continue;
    }
    const id = it.id.trim();
    const typeLower = typeof it.type === "string" ? it.type.toLowerCase() : "";
    if (it.active === false || it.archived === true || (typeLower && NON_CHAT_TYPES.has(typeLower)) || NON_CHAT_ID_RE.test(id)) {
      excludedCount += 1;
      continue;
    }
    const caps = asRec(it.capabilities);
    const supportedParams = Array.isArray(it.supported_parameters) ? it.supported_parameters : [];
    const features = Array.isArray(it.supported_features) ? it.supported_features.map((f) => String(f).toLowerCase()) : [];
    const supportsTools = typeof caps?.function_calling === "boolean"
      ? caps.function_calling
      : supportedParams.includes("tools") || features.some((f) => f === "tools" || f === "function_calling")
        ? true
        : undefined;
    const freeTier = id.endsWith(":free") ? true : isFreePrice(it.pricing);
    const contextWindow = posInt(it.context_window) ?? posInt(it.context_length) ?? posInt(it.max_context_length);
    const maxOutputTokens = posInt(it.max_completion_tokens) ?? posInt(it.max_output_tokens);
    models.push({
      id,
      ...(typeof (it.display_name ?? it.name) === "string" ? { displayName: String(it.display_name ?? it.name) } : {}),
      ...(contextWindow ? { contextWindow } : {}),
      ...(maxOutputTokens ? { maxOutputTokens } : {}),
      ...(supportsTools !== undefined ? { supportsTools } : {}),
      ...(freeTier !== undefined ? { freeTier } : {})
    });
  }
  const root = Array.isArray(body) ? undefined : asRec(body);
  const lastId = typeof root?.last_id === "string" && root.last_id.trim() ? root.last_id.trim() : null;
  return { models, excludedCount, nextQuery: root?.has_more === true && lastId ? { after_id: lastId } : null };
}

function buildListHeaders(
  entry: ProviderCatalogEntry,
  auth: ModelAuthStyle,
  apiKey: string | null
): Record<string, string> {
  const headers: Record<string, string> = { accept: "application/json", ...entry.extraHeaders };
  const trimmed = apiKey?.trim();
  if (auth === "none" || !trimmed) return headers;
  if (auth === "bearer") headers.authorization = `Bearer ${trimmed}`;
  else if (auth === "x-api-key") headers["x-api-key"] = trimmed;
  else if (auth === "x-goog-api-key") headers["x-goog-api-key"] = trimmed;
  return headers;
}

async function fetchModelList(
  fetchImpl: typeof fetch,
  entry: ProviderCatalogEntry,
  url: string,
  shape: ModelListShape,
  auth: ModelAuthStyle,
  apiKey: string | null,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<{ models: DiscoveredModelEntry[]; excludedCount: number }> {
  const models: DiscoveredModelEntry[] = [];
  const seen = new Set<string>();
  let excludedCount = 0;
  let query: Record<string, string> | null = null;
  const headers = buildListHeaders(entry, auth, apiKey);

  for (let page = 0; page < DISCOVERY_MAX_PAGES; page += 1) {
    const targetUrl = query
      ? `${url}${url.includes("?") ? "&" : "?"}${new URLSearchParams(query).toString()}`
      : url;
    const pageSignal = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
      : AbortSignal.timeout(timeoutMs);
    const response = await fetchImpl(targetUrl, {
      method: "GET",
      headers,
      redirect: "error",
      signal: pageSignal
    });
    const text = await response.text();
    if (!response.ok) {
      throw classifyProviderError(entry.id, response.status, text, response.headers);
    }
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new ModelRouterProviderError("server", `${entry.id} model list returned invalid JSON`, { provider: entry.id, statusCode: response.status });
    }
    const parsed = parseModelListPage(shape, json);
    excludedCount += parsed.excludedCount;
    for (const model of parsed.models) {
      if (!seen.has(model.id)) {
        seen.add(model.id);
        models.push(model);
      }
    }
    if (!parsed.nextQuery) break;
    query = parsed.nextQuery;
  }

  return { models: sortDiscoveredModels(entry.id, models), excludedCount };
}

function googleModelRank(id: string): [number, number, number, number, string] {
  const lower = id.toLowerCase();
  const isGemini = lower.startsWith("gemini-");
  const isGemma = lower.startsWith("gemma-");
  const familyTier = isGemini ? 0 : isGemma ? 1 : 2;
  const verMatch = /^(?:gemini|gemma)-(\d+)(?:\.(\d+))?/u.exec(lower);
  const major = verMatch ? Number(verMatch[1]) : 0;
  const minor = verMatch && verMatch[2] !== undefined ? Number(verMatch[2]) : 0;
  const versionScore = isGemini && lower.includes("-latest") ? 9999 : major * 100 + minor;
  const isDatedOrExp = /-\d{3,}$|-\d{2}-\d{2}|-exp\b|experimental/u.test(lower) ? 1 : 0;
  const tierWeight = lower.includes("pro") ? 0 : lower.includes("flash-lite") ? 2 : lower.includes("flash") ? 1 : 3;
  return [familyTier, -versionScore, isDatedOrExp, tierWeight, lower];
}

/** Orders discovered models so the newest relevant chat models appear first for providers that list oldest-first. */
export function sortDiscoveredModels(providerId: string, models: DiscoveredModelEntry[]): DiscoveredModelEntry[] {
  if (providerId !== "google" || models.length <= 1) return models;
  return [...models].sort((a, b) => {
    const ka = googleModelRank(a.id);
    const kb = googleModelRank(b.id);
    for (let i = 0; i < 4; i += 1) {
      if (ka[i] !== kb[i]) return (ka[i] as number) - (kb[i] as number);
    }
    return ka[4].localeCompare(kb[4]);
  });
}

export async function discoverProviderModels(input: {
  provider: ProviderCatalogEntry;
  apiKey?: string | null | undefined;
  baseUrl?: string | null | undefined;
  accountId?: string | null | undefined;
  keyId?: string | undefined;
  fetchImpl?: typeof fetch | undefined;
  timeoutMs?: number | undefined;
  signal?: AbortSignal | undefined;
  now?: (() => number) | undefined;
}): Promise<ModelDiscoveryResult> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const now = input.now ?? Date.now;
  const timeoutMs = input.timeoutMs ?? DISCOVERY_TIMEOUT_MS;
  const apiKey = input.apiKey?.trim() || null;
  const secrets = apiKey ? [apiKey] : [];
  const fetchedAtMs = now();

  if (!input.provider.modelListUrl) {
    return {
      provider: input.provider.id,
      ...(input.keyId ? { keyId: input.keyId } : {}),
      ok: true,
      models: [],
      excludedCount: 0,
      fetchedAtMs
    };
  }

  let primaryUrl: string;
  try {
    primaryUrl = resolveProviderCatalogUrl(input.provider.modelListUrl, input.provider, {
      baseUrl: input.baseUrl,
      accountId: input.accountId
    });
  } catch (err) {
    return {
      provider: input.provider.id,
      ...(input.keyId ? { keyId: input.keyId } : {}),
      ok: false,
      models: [],
      excludedCount: 0,
      error: maskSecrets(err instanceof Error ? err.message : String(err), secrets),
      fetchedAtMs
    };
  }

  const primaryAuth: ModelAuthStyle = input.provider.modelListAuth ?? input.provider.auth;
  try {
    const result = await fetchModelList(
      fetchImpl,
      input.provider,
      primaryUrl,
      input.provider.modelListShape,
      primaryAuth,
      apiKey,
      timeoutMs,
      input.signal
    );
    return {
      provider: input.provider.id,
      ...(input.keyId ? { keyId: input.keyId } : {}),
      ok: true,
      models: result.models,
      excludedCount: result.excludedCount,
      fetchedAtMs: now()
    };
  } catch (primaryErr) {
    const isAuthOrCredit = primaryErr instanceof ModelRouterProviderError &&
      (primaryErr.kind === "auth_invalid" || primaryErr.kind === "out_of_credits");
    if (!isAuthOrCredit && input.provider.modelListFallbackUrl) {
      try {
        const fallbackUrl = resolveProviderCatalogUrl(input.provider.modelListFallbackUrl, input.provider, {
          baseUrl: input.baseUrl,
          accountId: input.accountId
        });
        const fallback = await fetchModelList(
          fetchImpl,
          input.provider,
          fallbackUrl,
          "openai",
          input.provider.auth,
          apiKey,
          timeoutMs,
          input.signal
        );
        return {
          provider: input.provider.id,
          ...(input.keyId ? { keyId: input.keyId } : {}),
          ok: true,
          models: fallback.models,
          excludedCount: fallback.excludedCount,
          fetchedAtMs: now()
        };
      } catch (fallbackErr) {
        return {
          provider: input.provider.id,
          ...(input.keyId ? { keyId: input.keyId } : {}),
          ok: false,
          models: [],
          excludedCount: 0,
          error: maskSecrets(fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr), secrets),
          fetchedAtMs: now()
        };
      }
    }
    return {
      provider: input.provider.id,
      ...(input.keyId ? { keyId: input.keyId } : {}),
      ok: false,
      models: [],
      excludedCount: 0,
      error: maskSecrets(primaryErr instanceof Error ? primaryErr.message : String(primaryErr), secrets),
      fetchedAtMs: now()
    };
  }
}
