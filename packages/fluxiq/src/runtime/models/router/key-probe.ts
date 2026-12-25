// Zero-token key validation: model listing, DeepSeek /user/balance, OpenRouter /key, Ollama Cloud /api/balance, and keyless local ping.

import type { ModelApiKind, ModelKeyProbeResult } from "@fluxiq/contracts/platform";
import {
  resolveProviderCatalogUrl,
  type ProviderCatalogEntry
} from "../catalog/index.ts";
import { discoverProviderModels } from "./discovery.ts";
import { classifyProviderError, maskSecrets } from "./errors.ts";

export const KEY_PROBE_TIMEOUT_MS = 15_000;

function asRec(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function buildInfoHeaders(entry: ProviderCatalogEntry, apiKey: string | null): Record<string, string> {
  const headers: Record<string, string> = { accept: "application/json", ...entry.extraHeaders };
  const trimmed = apiKey?.trim();
  if (!trimmed || entry.auth === "none") return headers;
  if (entry.auth === "bearer") headers.authorization = `Bearer ${trimmed}`;
  else if (entry.auth === "x-api-key") headers["x-api-key"] = trimmed;
  else if (entry.auth === "x-goog-api-key") headers["x-goog-api-key"] = trimmed;
  return headers;
}

async function probeKeyInfoBalance(input: {
  provider: ProviderCatalogEntry;
  apiKey: string | null;
  baseUrl?: string | null | undefined;
  accountId?: string | null | undefined;
  fetchImpl: typeof fetch;
  timeoutMs: number;
  signal?: AbortSignal | undefined;
}): Promise<{ ok: boolean; outcome?: ModelKeyProbeResult["outcome"]; statusCode?: number; detail?: string; balanceAvailable?: boolean }> {
  if (!input.provider.keyInfoUrl || !input.provider.keyInfoShape) return { ok: true };
  let url: string;
  try {
    url = resolveProviderCatalogUrl(input.provider.keyInfoUrl, input.provider, {
      baseUrl: input.baseUrl,
      accountId: input.accountId
    });
  } catch {
    return { ok: true };
  }
  const signal = input.signal
    ? AbortSignal.any([input.signal, AbortSignal.timeout(input.timeoutMs)])
    : AbortSignal.timeout(input.timeoutMs);
  const response = await input.fetchImpl(url, {
    method: "GET",
    headers: buildInfoHeaders(input.provider, input.apiKey),
    redirect: "error",
    signal
  });
  const text = await response.text();
  if (!response.ok) {
    const classified = classifyProviderError(input.provider.id, response.status, text, response.headers);
    if (classified.kind === "auth_invalid") {
      return { ok: false, outcome: "provider_refused", statusCode: response.status, detail: classified.message };
    }
    if (classified.kind === "out_of_credits") {
      return { ok: false, outcome: "no_credit", statusCode: response.status, detail: classified.message, balanceAvailable: false };
    }
    if (classified.kind === "rate_limited") {
      return { ok: false, outcome: "rate_limited", statusCode: response.status, detail: classified.message };
    }
    // Non-auth balance endpoint error (e.g. proxy omits /user/balance): treat listing result as authoritative.
    return { ok: true, statusCode: response.status };
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: true, statusCode: response.status };
  }
  const body = asRec(json);
  if (!body) return { ok: true, statusCode: response.status };

  if (input.provider.keyInfoShape === "deepseek_balance") {
    if (body.is_available === false) {
      return { ok: false, outcome: "no_credit", statusCode: response.status, detail: `${input.provider.displayName} reports no credit left.`, balanceAvailable: false };
    }
    const infos = Array.isArray(body.balance_infos) ? body.balance_infos : [];
    const positive = infos.some((info) => {
      const rec = asRec(info);
      return rec !== undefined && Number(rec.total_balance) > 0;
    });
    if (!positive && infos.length > 0) {
      return { ok: false, outcome: "no_credit", statusCode: response.status, detail: `${input.provider.displayName} reports zero remaining balance.`, balanceAvailable: false };
    }
    return { ok: true, statusCode: response.status, balanceAvailable: true };
  }

  if (input.provider.keyInfoShape === "openrouter_key") {
    const data = asRec(body.data) ?? body;
    const limit = typeof data.limit === "number" ? data.limit : null;
    const usage = typeof data.usage === "number" ? data.usage : null;
    const remaining = typeof data.limit_remaining === "number"
      ? data.limit_remaining
      : limit !== null && usage !== null
        ? limit - usage
        : null;
    if (remaining !== null && remaining <= 0 && data.is_free_tier !== true) {
      return { ok: false, outcome: "no_credit", statusCode: response.status, detail: "OpenRouter key reports no remaining credit limit.", balanceAvailable: false };
    }
    return { ok: true, statusCode: response.status, balanceAvailable: true };
  }

  if (input.provider.keyInfoShape === "ollama_balance") {
    const available = typeof body.available === "boolean"
      ? body.available
      : typeof body.balance === "number"
        ? body.balance > 0
        : undefined;
    if (available === false) {
      return { ok: false, outcome: "no_credit", statusCode: response.status, detail: "Ollama Cloud reports no remaining balance.", balanceAvailable: false };
    }
    return { ok: true, statusCode: response.status, ...(available !== undefined ? { balanceAvailable: available } : {}) };
  }

  return { ok: true, statusCode: response.status };
}

/** Validates a provider key (or keyless local server) with zero completion tokens spent. */
export async function probeModelKey(input: {
  provider: ProviderCatalogEntry;
  keyId?: string | undefined;
  apiKey?: string | null | undefined;
  baseUrl?: string | null | undefined;
  accountId?: string | null | undefined;
  apiKind?: ModelApiKind | null | undefined;
  fetchImpl?: typeof fetch | undefined;
  timeoutMs?: number | undefined;
  signal?: AbortSignal | undefined;
  now?: (() => number) | undefined;
}): Promise<ModelKeyProbeResult> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const now = input.now ?? Date.now;
  const timeoutMs = input.timeoutMs ?? KEY_PROBE_TIMEOUT_MS;
  const startedAt = now();
  const apiKey = input.apiKey?.trim() || null;
  const secrets = apiKey ? [apiKey] : [];

  const effectiveProvider: ProviderCatalogEntry = input.apiKind && input.apiKind !== input.provider.apiKind
    ? {
      ...input.provider,
      apiKind: input.apiKind,
      auth: input.apiKind === "anthropic" ? "x-api-key" : input.provider.auth,
      modelListShape: input.apiKind === "anthropic" ? "anthropic" : "openai",
      extraHeaders: input.apiKind === "anthropic"
        ? { ...input.provider.extraHeaders, "anthropic-version": "2026-10-21" }
        : input.provider.extraHeaders
    }
    : input.provider;

  if (effectiveProvider.keyPolicy === "required" && !apiKey) {
    return {
      ...(input.keyId ? { keyId: input.keyId } : {}),
      provider: effectiveProvider.id,
      ok: false,
      outcome: "skipped",
      latencyMs: 0,
      detail: `${effectiveProvider.displayName} requires an API key.`
    };
  }

  try {
    const listing = await discoverProviderModels({
      provider: effectiveProvider,
      apiKey,
      baseUrl: input.baseUrl,
      accountId: input.accountId,
      keyId: input.keyId,
      fetchImpl,
      timeoutMs,
      signal: input.signal,
      now
    });

    if (!listing.ok) {
      const errorText = maskSecrets(listing.error ?? `${effectiveProvider.displayName} probe failed`, secrets);
      const statusMatch = /\bHTTP (\d{3})\b/u.exec(errorText);
      const statusCode = statusMatch ? Number(statusMatch[1]) : undefined;
      const outcome: ModelKeyProbeResult["outcome"] =
        statusCode === 401 || statusCode === 403
          ? "provider_refused"
          : statusCode === 402
            ? "no_credit"
            : statusCode === 429
              ? "rate_limited"
              : "provider_unreachable";
      return {
        ...(input.keyId ? { keyId: input.keyId } : {}),
        provider: effectiveProvider.id,
        ok: false,
        outcome,
        ...(statusCode !== undefined ? { statusCode } : {}),
        latencyMs: Math.max(0, now() - startedAt),
        detail: errorText.slice(0, 400)
      };
    }

    const balance = await probeKeyInfoBalance({
      provider: effectiveProvider,
      apiKey,
      baseUrl: input.baseUrl,
      accountId: input.accountId,
      fetchImpl,
      timeoutMs,
      signal: input.signal
    });
    const latencyMs = Math.max(0, now() - startedAt);
    const modelIds = listing.models.map((m) => m.id).slice(0, 50);

    if (!balance.ok) {
      return {
        ...(input.keyId ? { keyId: input.keyId } : {}),
        provider: effectiveProvider.id,
        ok: false,
        outcome: balance.outcome ?? "no_credit",
        ...(balance.statusCode !== undefined ? { statusCode: balance.statusCode } : {}),
        latencyMs,
        detail: maskSecrets(balance.detail ?? "Balance check failed.", secrets).slice(0, 400),
        discoveredModels: modelIds,
        ...(balance.balanceAvailable !== undefined ? { balanceAvailable: balance.balanceAvailable } : {})
      };
    }

    return {
      ...(input.keyId ? { keyId: input.keyId } : {}),
      provider: effectiveProvider.id,
      ok: true,
      outcome: "answered",
      ...(balance.statusCode !== undefined ? { statusCode: balance.statusCode } : { statusCode: 200 }),
      latencyMs,
      discoveredModels: modelIds,
      ...(balance.balanceAvailable !== undefined ? { balanceAvailable: balance.balanceAvailable } : {})
    };
  } catch (err) {
    return {
      ...(input.keyId ? { keyId: input.keyId } : {}),
      provider: effectiveProvider.id,
      ok: false,
      outcome: "provider_unreachable",
      latencyMs: Math.max(0, now() - startedAt),
      detail: maskSecrets(err instanceof Error ? err.message : String(err), secrets).slice(0, 400)
    };
  }
}
