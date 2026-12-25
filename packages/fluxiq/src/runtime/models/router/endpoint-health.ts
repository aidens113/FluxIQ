// Per-endpoint EWMA latency tracker, short cooldowns, and learned HTTP 413 `maxInputTokens` ceilings.

import type {
  EndpointHealthStatus,
  ModelProviderId,
  ModelRouterEndpointHealth
} from "@fluxiq/contracts/platform";
import type { RouterErrorKind } from "./errors.ts";

export const ENDPOINT_EWMA_ALPHA = 0.35;
export const ENDPOINT_TRANSIENT_COOLDOWN_MS = 20_000;
export const ENDPOINT_SHORT_COOLDOWN_MS = 60_000;
export const ENDPOINT_UNKNOWN_MODEL_COOLDOWN_MS = 5 * 60_000;
export const ENDPOINT_SLOW_LATENCY_RATIO = 0.85;
export const DEFAULT_ATTEMPT_TIMEOUT_MS = 25_000;

const PERSISTENT_FAILURE_KINDS: ReadonlySet<RouterErrorKind> = new Set([
  "unknown_model",
  "auth_invalid",
  "bad_request"
]);
const NON_STICKY_FAILURE_KINDS: ReadonlySet<RouterErrorKind> = new Set(["rate_limited", "not_in_plan"]);

export function estimateRequestInputTokens(req: {
  messages: readonly unknown[];
  system?: string | undefined;
  tools?: readonly unknown[] | undefined;
}): number {
  let chars = req.system ? req.system.length : 0;
  try {
    chars += JSON.stringify(req.messages).length;
    if (req.tools && req.tools.length > 0) chars += JSON.stringify(req.tools).length;
  } catch {
    /* best-effort: non-serializable input falls back to system chars */
  }
  return Math.max(1, Math.ceil(chars / 4));
}

const LIMIT_PATTERNS: readonly RegExp[] = [
  /\blimit[:\s]+(\d[\d,]*)/iu,
  /maximum context length is (\d[\d,]*)/iu,
  /\bmax(?:imum)?(?: input)? tokens(?: is|:)?\s*(\d[\d,]*)/iu
];

export function parseMaxInputTokensFromError(message: string): number | null {
  for (const pattern of LIMIT_PATTERNS) {
    const match = pattern.exec(message);
    if (!match?.[1]) continue;
    const parsed = Number.parseInt(match[1].replace(/,/gu, ""), 10);
    if (Number.isFinite(parsed) && parsed >= 100) return parsed;
  }
  return null;
}

export function computeEndpointCooldownMs(kind: RouterErrorKind): number | null {
  if (kind === "unknown_model") return ENDPOINT_UNKNOWN_MODEL_COOLDOWN_MS;
  if (kind === "timeout" || kind === "server" || kind === "transport") return ENDPOINT_TRANSIENT_COOLDOWN_MS;
  if (kind === "bad_request") return ENDPOINT_SHORT_COOLDOWN_MS;
  return null;
}

type HealthEntry = {
  endpointId: string;
  provider: ModelProviderId;
  model: string;
  avgLatencyMs: number | null;
  lastLatencyMs: number | null;
  successCount: number;
  failureCount: number;
  consecutiveFailures: number;
  coolingUntilMs: number | null;
  lastFailureKind: RouterErrorKind | null;
  maxInputTokens: number | null;
  lastProbedAtMs: number | null;
  lastUsedAtMs: number | null;
  lastError: string | null;
};

function computeStatus(entry: HealthEntry, nowMs: number, attemptTimeoutMs: number): EndpointHealthStatus {
  if (entry.coolingUntilMs !== null && entry.coolingUntilMs > nowMs) return "cooling";
  if (entry.consecutiveFailures >= 2) {
    const persistent = entry.lastFailureKind !== null && PERSISTENT_FAILURE_KINDS.has(entry.lastFailureKind);
    const nonCooling = entry.coolingUntilMs === null && (entry.lastFailureKind === null || !NON_STICKY_FAILURE_KINDS.has(entry.lastFailureKind));
    if (persistent || nonCooling || entry.consecutiveFailures >= 4) return "failed";
  }
  if (entry.avgLatencyMs !== null && entry.avgLatencyMs > attemptTimeoutMs * ENDPOINT_SLOW_LATENCY_RATIO) return "slow";
  if (entry.maxInputTokens !== null) return "payload_limited";
  if (entry.successCount > 0) return "healthy";
  return "untested";
}

function toSnapshot(entry: HealthEntry, nowMs: number, attemptTimeoutMs: number): ModelRouterEndpointHealth {
  return {
    endpointId: entry.endpointId,
    provider: entry.provider,
    model: entry.model,
    status: computeStatus(entry, nowMs, attemptTimeoutMs),
    avgLatencyMs: entry.avgLatencyMs,
    lastLatencyMs: entry.lastLatencyMs,
    successCount: entry.successCount,
    failureCount: entry.failureCount,
    consecutiveFailures: entry.consecutiveFailures,
    coolingUntilMs: entry.coolingUntilMs !== null && entry.coolingUntilMs > nowMs ? entry.coolingUntilMs : null,
    maxInputTokens: entry.maxInputTokens,
    lastProbedAtMs: entry.lastProbedAtMs,
    lastUsedAtMs: entry.lastUsedAtMs,
    lastError: entry.lastError
  };
}

export class EndpointHealthTracker {
  private readonly now: () => number;
  private readonly entries = new Map<string, HealthEntry>();

  constructor(now: () => number = () => Date.now()) {
    this.now = now;
  }

  hydrate(records: readonly ModelRouterEndpointHealth[]): void {
    for (const rec of records) {
      this.entries.set(rec.endpointId, {
        endpointId: rec.endpointId,
        provider: rec.provider,
        model: rec.model,
        avgLatencyMs: rec.avgLatencyMs,
        lastLatencyMs: rec.lastLatencyMs,
        successCount: rec.successCount,
        failureCount: rec.failureCount,
        consecutiveFailures: rec.consecutiveFailures,
        coolingUntilMs: rec.coolingUntilMs,
        lastFailureKind: rec.status === "failed" ? "bad_request" : null,
        maxInputTokens: rec.maxInputTokens,
        lastProbedAtMs: rec.lastProbedAtMs,
        lastUsedAtMs: rec.lastUsedAtMs,
        lastError: rec.lastError
      });
    }
  }

  private getOrCreate(endpointId: string, provider: ModelProviderId, model: string): HealthEntry {
    let entry = this.entries.get(endpointId);
    if (!entry) {
      entry = {
        endpointId,
        provider,
        model,
        avgLatencyMs: null,
        lastLatencyMs: null,
        successCount: 0,
        failureCount: 0,
        consecutiveFailures: 0,
        coolingUntilMs: null,
        lastFailureKind: null,
        maxInputTokens: null,
        lastProbedAtMs: null,
        lastUsedAtMs: null,
        lastError: null
      };
      this.entries.set(endpointId, entry);
    }
    return entry;
  }

  recordSuccess(params: {
    endpointId: string;
    provider: ModelProviderId;
    model: string;
    latencyMs: number;
    probed?: boolean | undefined;
    estimatedInputTokens?: number | undefined;
    attemptTimeoutMs?: number | undefined;
    atMs?: number | undefined;
  }): ModelRouterEndpointHealth {
    const ts = params.atMs ?? this.now();
    const entry = this.getOrCreate(params.endpointId, params.provider, params.model);
    const sample = Math.max(0, Math.round(params.latencyMs));
    entry.lastLatencyMs = sample;
    entry.avgLatencyMs = entry.avgLatencyMs === null
      ? sample
      : Math.round(ENDPOINT_EWMA_ALPHA * sample + (1 - ENDPOINT_EWMA_ALPHA) * entry.avgLatencyMs);
    entry.successCount += 1;
    entry.consecutiveFailures = 0;
    entry.coolingUntilMs = null;
    entry.lastFailureKind = null;
    entry.lastError = null;
    entry.lastUsedAtMs = ts;
    if (params.probed) entry.lastProbedAtMs = ts;
    if (
      params.estimatedInputTokens !== undefined &&
      entry.maxInputTokens !== null &&
      params.estimatedInputTokens > entry.maxInputTokens
    ) {
      entry.maxInputTokens = null;
    }
    return toSnapshot(entry, ts, params.attemptTimeoutMs ?? DEFAULT_ATTEMPT_TIMEOUT_MS);
  }

  /** Records a learned HTTP 413 payload ceiling without globally cooling the endpoint. */
  recordPayloadTooLarge(params: {
    endpointId: string;
    provider: ModelProviderId;
    model: string;
    estimatedInputTokens: number;
    errorMessage: string;
    attemptTimeoutMs?: number | undefined;
    atMs?: number | undefined;
  }): ModelRouterEndpointHealth {
    const ts = params.atMs ?? this.now();
    const entry = this.getOrCreate(params.endpointId, params.provider, params.model);
    const parsedLimit = parseMaxInputTokensFromError(params.errorMessage);
    const learned = parsedLimit ?? Math.max(1_000, Math.floor(params.estimatedInputTokens * 0.75));
    entry.maxInputTokens = entry.maxInputTokens !== null ? Math.min(entry.maxInputTokens, learned) : learned;
    entry.failureCount += 1;
    entry.lastError = params.errorMessage.slice(0, 300);
    entry.lastUsedAtMs = ts;
    return toSnapshot(entry, ts, params.attemptTimeoutMs ?? DEFAULT_ATTEMPT_TIMEOUT_MS);
  }

  recordFailure(params: {
    endpointId: string;
    provider: ModelProviderId;
    model: string;
    kind: RouterErrorKind;
    errorMessage: string;
    probed?: boolean | undefined;
    latencyMs?: number | undefined;
    attemptTimeoutMs?: number | undefined;
    cooldownMsOverride?: number | undefined;
    atMs?: number | undefined;
  }): ModelRouterEndpointHealth {
    const ts = params.atMs ?? this.now();
    const entry = this.getOrCreate(params.endpointId, params.provider, params.model);
    entry.failureCount += 1;
    entry.consecutiveFailures += 1;
    entry.lastFailureKind = params.kind;
    entry.lastError = params.errorMessage.slice(0, 300);
    entry.lastUsedAtMs = ts;
    if (params.probed) entry.lastProbedAtMs = ts;
    if (params.latencyMs !== undefined) entry.lastLatencyMs = Math.max(0, Math.round(params.latencyMs));
    const cooldownMs = params.cooldownMsOverride ?? computeEndpointCooldownMs(params.kind);
    if (cooldownMs !== null && cooldownMs > 0) entry.coolingUntilMs = ts + cooldownMs;
    return toSnapshot(entry, ts, params.attemptTimeoutMs ?? DEFAULT_ATTEMPT_TIMEOUT_MS);
  }

  getLastProbedAtMs(endpointId: string): number | null {
    return this.entries.get(endpointId)?.lastProbedAtMs ?? null;
  }

  isUntested(endpointId: string): boolean {
    const entry = this.entries.get(endpointId);
    if (!entry) return true;
    return entry.lastProbedAtMs === null && entry.successCount === 0 && entry.failureCount === 0;
  }

  getSnapshotMap(attemptTimeoutMs = DEFAULT_ATTEMPT_TIMEOUT_MS, atMs?: number): Map<string, ModelRouterEndpointHealth> {
    const ts = atMs ?? this.now();
    const out = new Map<string, ModelRouterEndpointHealth>();
    for (const [id, entry] of this.entries) out.set(id, toSnapshot(entry, ts, attemptTimeoutMs));
    return out;
  }

  getAll(attemptTimeoutMs = DEFAULT_ATTEMPT_TIMEOUT_MS, atMs?: number): ModelRouterEndpointHealth[] {
    const ts = atMs ?? this.now();
    const out: ModelRouterEndpointHealth[] = [];
    for (const entry of this.entries.values()) out.push(toSnapshot(entry, ts, attemptTimeoutMs));
    return out.sort((a, b) => a.endpointId.localeCompare(b.endpointId));
  }

  resetEndpoint(endpointId: string): void {
    this.entries.delete(endpointId);
  }

  resetProvider(provider: ModelProviderId): void {
    for (const [id, entry] of this.entries) {
      if (entry.provider === provider) this.entries.delete(id);
    }
  }
}
