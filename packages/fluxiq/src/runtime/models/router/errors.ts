// Error extraction, classification, HTTP 200 error-body detection, cooldown parsing, and secret redaction.

import type { ModelProviderId } from "@fluxiq/contracts/platform";

export type RouterErrorKind =
  | "rate_limited"
  | "auth_invalid"
  | "out_of_credits"
  | "not_in_plan"
  | "payload_too_large"
  | "server"
  | "timeout"
  | "transport"
  | "bad_request"
  | "unknown_model"
  | "policy"
  | "aborted";

export const BASE_COOLDOWN_MS = 30_000;
export const MAX_COOLDOWN_MS = 15 * 60_000;
export const OUT_OF_CREDITS_COOLDOWN_MS = 6 * 60 * 60_000;
export const NOT_IN_PLAN_COOLDOWN_MS = 24 * 60 * 60_000;
export const UPSTREAM_MODEL_COOLDOWN_MS = 30_000;
export const DAILY_MODEL_COOLDOWN_MS = 60 * 60_000;

const RETRYABLE_KINDS: ReadonlySet<RouterErrorKind> = new Set([
  "rate_limited",
  "server",
  "timeout",
  "transport"
]);

const KEY_LEVEL_KINDS: ReadonlySet<RouterErrorKind> = new Set([
  "rate_limited",
  "auth_invalid",
  "out_of_credits",
  "not_in_plan"
]);

export type ModelRouterProviderErrorOptions = {
  provider: ModelProviderId;
  statusCode?: number | undefined;
  retryAfterMs?: number | undefined;
  providerCode?: string | null | undefined;
  cause?: unknown;
};

export class ModelRouterProviderError extends Error {
  readonly kind: RouterErrorKind;
  readonly provider: ModelProviderId;
  readonly statusCode: number | undefined;
  readonly retryAfterMs: number | undefined;
  readonly retryable: boolean;
  readonly keyLevelFailure: boolean;
  readonly providerCode: string | null;

  constructor(kind: RouterErrorKind, message: string, options: ModelRouterProviderErrorOptions) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "ModelRouterProviderError";
    this.kind = kind;
    this.provider = options.provider;
    this.statusCode = options.statusCode;
    this.retryAfterMs = options.retryAfterMs;
    this.retryable = RETRYABLE_KINDS.has(kind);
    this.keyLevelFailure = KEY_LEVEL_KINDS.has(kind);
    this.providerCode = options.providerCode ?? null;
  }
}

export type HeaderLookup = Headers | Readonly<Record<string, string | undefined>> | null | undefined;

function getHeader(headers: HeaderLookup, name: string): string | null {
  if (!headers) return null;
  if (headers instanceof Headers) return headers.get(name);
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target && typeof value === "string") return value;
  }
  return null;
}

function parseDurationToMs(raw: string, nowMs: number): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d+(?:\.\d+)?$/u.test(trimmed)) {
    const num = Number(trimmed);
    if (!Number.isFinite(num) || num < 0) return null;
    if (num > 1e12) return Math.max(0, Math.round(num - nowMs));
    if (num > 1e9) return Math.max(0, Math.round(num * 1000 - nowMs));
    return Math.round(num * 1000);
  }
  const unitRe = /(\d+(?:\.\d+)?)(ms|h|m|s)/giu;
  let totalMs = 0;
  let matched = false;
  for (const m of trimmed.matchAll(unitRe)) {
    const value = Number(m[1]);
    const unit = (m[2] ?? "").toLowerCase();
    if (!Number.isFinite(value)) continue;
    matched = true;
    if (unit === "ms") totalMs += value;
    else if (unit === "s") totalMs += value * 1_000;
    else if (unit === "m") totalMs += value * 60_000;
    else if (unit === "h") totalMs += value * 3_600_000;
  }
  if (matched) return Math.round(totalMs);
  const dateMs = Date.parse(trimmed);
  return Number.isFinite(dateMs) ? Math.max(0, dateMs - nowMs) : null;
}

const RESET_HEADERS = [
  "x-ratelimit-reset-requests",
  "x-ratelimit-reset-tokens",
  "anthropic-ratelimit-requests-reset",
  "anthropic-ratelimit-tokens-reset",
  "anthropic-ratelimit-input-tokens-reset",
  "anthropic-ratelimit-output-tokens-reset"
] as const;

export function parseCooldownMs(headers: HeaderLookup, consecutiveFailures = 0, nowMs = Date.now()): number {
  let waitMs: number | null = null;
  const retryAfterMsRaw = getHeader(headers, "retry-after-ms");
  if (retryAfterMsRaw) {
    const num = Number(retryAfterMsRaw.trim());
    if (Number.isFinite(num) && num > 0) waitMs = Math.round(num);
  }
  const retryAfterRaw = getHeader(headers, "retry-after");
  if (retryAfterRaw) {
    const ms = parseDurationToMs(retryAfterRaw, nowMs);
    if (ms !== null && ms > 0) waitMs = waitMs === null ? ms : Math.max(waitMs, ms);
  }
  for (const name of RESET_HEADERS) {
    const raw = getHeader(headers, name);
    if (!raw) continue;
    const ms = parseDurationToMs(raw, nowMs);
    if (ms !== null && ms > 0) waitMs = waitMs === null ? ms : Math.max(waitMs, ms);
  }
  if (waitMs !== null && waitMs > 0) return Math.min(Math.max(waitMs, 1_000), MAX_COOLDOWN_MS);
  const exponent = Math.min(Math.max(0, Math.floor(consecutiveFailures)), 6);
  return Math.min(MAX_COOLDOWN_MS, BASE_COOLDOWN_MS * 2 ** exponent);
}

export type ParsedErrorBody = {
  message: string;
  code: string | null;
  numericStatus: number | null;
  retryDelayMs?: number | null;
  quotaDetails?: string[];
  zeroQuota?: boolean;
};

const RETRY_IN_RE = /please retry in (\d+(?:\.\d+)?)\s*(ms|s|m)/iu;
const asText = (v: unknown): string | null =>
  typeof v === "string" && v.length > 0 ? v : typeof v === "number" && Number.isFinite(v) ? String(v) : null;

function parseRetryInMessageMs(message: string): number | null {
  const match = RETRY_IN_RE.exec(message);
  if (!match?.[1] || !match[2]) return null;
  const ms = parseDurationToMs(`${match[1]}${match[2]}`, 0);
  return ms !== null && ms > 0 ? ms : null;
}

function parseGoogleErrorDetails(details: unknown): { retryDelayMs: number | null; quotaDetails: string[]; zeroQuota: boolean } {
  let retryDelayMs: number | null = null;
  const quotaDetails: string[] = [];
  let zeroQuota = false;
  if (!Array.isArray(details)) return { retryDelayMs, quotaDetails, zeroQuota };
  for (const raw of details) {
    if (!raw || typeof raw !== "object") continue;
    const d = raw as Record<string, unknown>;
    const t = typeof d["@type"] === "string" ? d["@type"] : "";
    if (retryDelayMs === null && (t.includes("RetryInfo") || t === "") && typeof d.retryDelay === "string") {
      const parsed = parseDurationToMs(d.retryDelay, 0);
      if (parsed !== null && parsed > 0) retryDelayMs = parsed;
    }
    if ((t.includes("QuotaFailure") || t === "") && Array.isArray(d.violations)) {
      for (const rawV of d.violations) {
        if (!rawV || typeof rawV !== "object") continue;
        const v = rawV as Record<string, unknown>;
        for (const field of ["quotaId", "quotaMetric", "quotaValue", "description"] as const) {
          const text = asText(v[field]);
          if (text) quotaDetails.push(text);
          if (field === "quotaValue" && text === "0") zeroQuota = true;
        }
      }
    }
  }
  return { retryDelayMs, quotaDetails, zeroQuota };
}

/** Extracts normalized error details across OpenAI, OpenRouter, Anthropic, Google, and Cloudflare envelopes. */
export function extractErrorBody(json: unknown): ParsedErrorBody | null {
  const root = Array.isArray(json) ? json[0] : json;
  if (!root || typeof root !== "object") return null;
  const rec = root as Record<string, unknown>;
  if (typeof rec.error === "string" && rec.error.length > 0) {
    return { message: rec.error, code: null, numericStatus: null, retryDelayMs: parseRetryInMessageMs(rec.error) };
  }
  if (rec.error && typeof rec.error === "object") {
    const err = rec.error as Record<string, unknown>;
    const num = typeof err.code === "number" && err.code >= 100 && err.code < 600 ? err.code : null;
    const meta = err.metadata && typeof err.metadata === "object" ? ` ${JSON.stringify(err.metadata).slice(0, 300)}` : "";
    const message = `${asText(err.message) ?? "provider error"}${meta}`;
    const details = parseGoogleErrorDetails(err.details);
    return {
      message,
      code: asText(err.type) ?? asText(err.status) ?? asText(err.code),
      numericStatus: num,
      retryDelayMs: details.retryDelayMs ?? parseRetryInMessageMs(message),
      ...(details.quotaDetails.length > 0 ? { quotaDetails: details.quotaDetails } : {}),
      ...(details.zeroQuota ? { zeroQuota: true } : {})
    };
  }
  if (rec.success === false && Array.isArray(rec.errors) && rec.errors.length > 0) {
    const err = (rec.errors[0] ?? {}) as Record<string, unknown>;
    const message = asText(err.message) ?? "provider error";
    return { message, code: asText(err.code), numericStatus: null, retryDelayMs: parseRetryInMessageMs(message) };
  }
  return null;
}

const POLICY_RE = /content[ _-]?policy|content[ _-]?filter|moderation|flagged|safety|responsible[ _-]?ai/iu;
export const NOT_IN_PLAN_RE = /not included in your (?:free )?(?:usage|plan)|not (?:available|included) (?:on|in|with) your (?:current )?plan|requires? a (?:paid|pro|higher) (?:plan|tier|subscription)|upgrade (?:your plan )?to (?:use|access) this model|being rolled out|not yet available to you/iu;
const CREDITS_RE = /enforced_spend_limit|spend[ _-]?limit|insufficient_quota|insufficient[ _-]?credits|out of credits|credit balance|billing_not_active/iu;
const OLLAMA_MONTHLY_RE = /\bhave reached your monthly usage limit\b/iu;
const OPENROUTER_DAILY_LIMIT_RE = /free-models-per-day/iu;
const UPSTREAM_MODEL_CONGESTED_RE = /provider returned error|temporarily rate[- ]?limited upstream/iu;
const GOOGLE_DAILY_QUOTA_RE = /per[ _-]?day|PerDay|daily|\bRPD\b|limit:\s*0/iu;
const PAYLOAD_TOO_LARGE_RE = /request too large|tokens per minute|\btpm\b|context_length_exceeded|maximum context length|prompt is too long|payload too large|entity too large/iu;

function safeJsonParse(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return null;
  try {
    return JSON.parse(trimmed);
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

export function classifyProviderError(
  provider: ModelProviderId,
  status: number,
  bodyText: string,
  headers?: HeaderLookup,
  consecutiveFailures = 0,
  nowMs = Date.now()
): ModelRouterProviderError {
  const parsed = extractErrorBody(safeJsonParse(bodyText));
  const detail = parsed ? `${parsed.code ? `${parsed.code}: ` : ""}${parsed.message}` : bodyText.trim() || "upstream error";
  const message = `${provider} HTTP ${status}: ${detail.slice(0, 320)}`;
  const quotaText = parsed?.quotaDetails?.length ? ` ${parsed.quotaDetails.join(" ")}` : "";
  const haystack = `${parsed?.code ?? ""} ${parsed?.message ?? bodyText.slice(0, 1500)}${quotaText}`;
  const base = { provider, statusCode: status, providerCode: parsed?.code ?? null };

  if ((status === 402 || status === 403) && NOT_IN_PLAN_RE.test(haystack)) {
    return new ModelRouterProviderError("not_in_plan", message, { ...base, retryAfterMs: NOT_IN_PLAN_COOLDOWN_MS });
  }
  if (status === 402) {
    return new ModelRouterProviderError("out_of_credits", message, { ...base, retryAfterMs: OUT_OF_CREDITS_COOLDOWN_MS });
  }
  if (status === 451 || ((status === 400 || status === 403) && POLICY_RE.test(haystack))) {
    return new ModelRouterProviderError("policy", message, base);
  }
  if (status === 401 || status === 403) {
    return new ModelRouterProviderError("auth_invalid", message, base);
  }
  if (status === 429) {
    if (CREDITS_RE.test(haystack) || (provider === "ollama_cloud" && OLLAMA_MONTHLY_RE.test(haystack))) {
      return new ModelRouterProviderError("out_of_credits", message, { ...base, retryAfterMs: OUT_OF_CREDITS_COOLDOWN_MS });
    }
    if (provider === "openrouter" && OPENROUTER_DAILY_LIMIT_RE.test(haystack)) {
      return new ModelRouterProviderError("rate_limited", message, { ...base, retryAfterMs: parseCooldownMs(headers, consecutiveFailures, nowMs) });
    }
    if (provider === "openrouter" && UPSTREAM_MODEL_CONGESTED_RE.test(haystack)) {
      return new ModelRouterProviderError("not_in_plan", message, { ...base, retryAfterMs: UPSTREAM_MODEL_COOLDOWN_MS });
    }
    if (provider === "google") {
      if (parsed?.zeroQuota === true || GOOGLE_DAILY_QUOTA_RE.test(haystack)) {
        return new ModelRouterProviderError("not_in_plan", message, { ...base, retryAfterMs: DAILY_MODEL_COOLDOWN_MS });
      }
      const retryDelayMs = parsed?.retryDelayMs ?? parseRetryInMessageMs(bodyText);
      const retryAfterMs = retryDelayMs !== null && retryDelayMs > 0
        ? Math.min(retryDelayMs + 1_000, 90_000)
        : Math.min(30_000, parseCooldownMs(headers, consecutiveFailures, nowMs));
      return new ModelRouterProviderError("not_in_plan", message, { ...base, retryAfterMs });
    }
    return new ModelRouterProviderError("rate_limited", message, { ...base, retryAfterMs: parseCooldownMs(headers, consecutiveFailures, nowMs) });
  }
  if (status === 404) return new ModelRouterProviderError("unknown_model", message, base);
  if (status === 408) return new ModelRouterProviderError("timeout", message, base);
  if (status === 413 || (status === 400 && PAYLOAD_TOO_LARGE_RE.test(haystack))) {
    return new ModelRouterProviderError("payload_too_large", message, base);
  }
  if (status >= 400 && status < 500) return new ModelRouterProviderError("bad_request", message, base);
  const serverWait = getHeader(headers, "retry-after") || getHeader(headers, "retry-after-ms")
    ? parseCooldownMs(headers, consecutiveFailures, nowMs)
    : undefined;
  return new ModelRouterProviderError("server", message, { ...base, ...(serverWait !== undefined ? { retryAfterMs: serverWait } : {}) });
}

/** Detects HTTP 200 responses that carry an error body (OpenRouter, proxies, Cloudflare). */
export function errorInOkBody(
  provider: ModelProviderId,
  json: unknown,
  headers?: HeaderLookup,
  consecutiveFailures = 0,
  nowMs = Date.now()
): ModelRouterProviderError | null {
  if (!json || typeof json !== "object" || Array.isArray(json)) return null;
  const obj = json as Record<string, unknown>;
  if (obj.choices !== undefined || obj.content !== undefined) return null;
  const parsed = extractErrorBody(json);
  if (!parsed) return null;
  const status = parsed.numericStatus ?? (POLICY_RE.test(`${parsed.code ?? ""} ${parsed.message}`) ? 400 : 502);
  return classifyProviderError(provider, status, JSON.stringify(json), headers, consecutiveFailures, nowMs);
}

export function isKeyFailure(err: unknown): err is ModelRouterProviderError {
  return err instanceof ModelRouterProviderError && (err.kind === "auth_invalid" || err.kind === "out_of_credits");
}

const SECRET_PATTERNS: readonly RegExp[] = [
  /\bsk-ant-[A-Za-z0-9_-]{8,}\b/gu,
  /\bsk-or-v1-[A-Za-z0-9_-]{8,}\b/gu,
  /\bsk-[A-Za-z0-9_-]{12,}\b/gu,
  /\bgsk_[A-Za-z0-9_-]{10,}\b/gu,
  /\bAIza[A-Za-z0-9_-]{12,}\b/gu,
  /\bcsk-[A-Za-z0-9_-]{10,}\b/gu,
  /\bhf_[A-Za-z0-9_-]{10,}\b/gu,
  /\bnvapi-[A-Za-z0-9_-]{10,}\b/gu,
  /\bxai-[A-Za-z0-9_-]{10,}\b/gu,
  /\bpplx-[A-Za-z0-9_-]{10,}\b/gu,
  /\bghp_[A-Za-z0-9]{16,}\b/gu,
  /\bgithub_pat_[A-Za-z0-9_]{16,}\b/gu
];

export function maskSecrets(text: string, secrets: readonly string[] = []): string {
  let out = text;
  const sorted = [...secrets]
    .filter((item) => typeof item === "string" && item.length >= 4)
    .sort((a, b) => b.length - a.length);
  for (const secret of sorted) {
    out = out.split(secret).join("[REDACTED]");
  }
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, "[REDACTED]");
  }
  return out;
}
