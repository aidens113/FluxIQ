// Concurrent endpoint latency probe (`"Reply OK"`, maxTokens: 8); strictly skips paid keys when `paidPolicy === "never"`.

import type {
  ModelEndpointProbeResponse,
  ModelProviderId,
  ModelRouterEndpoint,
  ModelRouterSettings
} from "@fluxiq/contracts/platform";
import type { ProviderCircuitBreakers } from "./breaker.ts";
import type { EndpointHealthTracker } from "./endpoint-health.ts";
import { maskSecrets, ModelRouterProviderError } from "./errors.ts";
import { invokeProviderEndpoint } from "./executor.ts";
import {
  collectCandidateEndpoints,
  isPaidBillingClass,
  orderKeysForProvider,
  resolveEndpointOverride
} from "./selector.ts";
import type { ModelRouterKeyRecord, ModelRouterKeyState, ModelRouterUsageSnapshot } from "./types.ts";

export const DEFAULT_ENDPOINT_PROBE_TIMEOUT_MS = 12_000;
export const DEFAULT_ENDPOINT_PROBE_CONCURRENCY = 4;
export const AUTO_ENDPOINT_PROBE_TTL_MS = 5 * 60_000;

export type ProbeEndpointsContext = {
  settings: ModelRouterSettings;
  keys: readonly ModelRouterKeyRecord[];
  keyStates: ReadonlyMap<string, ModelRouterKeyState>;
  usage: ReadonlyMap<string, ModelRouterUsageSnapshot>;
  breakers: ProviderCircuitBreakers;
  endpointHealth: EndpointHealthTracker;
  discoveredModels?: ReadonlyMap<string, readonly string[]> | undefined;
  resolveSecret: (key: ModelRouterKeyRecord) => Promise<string>;
  onKeyFailure: (key: ModelRouterKeyRecord, err: ModelRouterProviderError, model: string, secret: string, atMs: number) => Promise<void>;
  onHealthUpdate?: ((health: ReturnType<EndpointHealthTracker["getAll"]>[number]) => Promise<void>) | undefined;
  fetchImpl: typeof fetch;
  now: () => number;
};

type ProbeTarget = {
  endpoint: ModelRouterEndpoint;
  key: ModelRouterKeyRecord;
};

function collectTargets(ctx: ProbeEndpointsContext, force: boolean, nowMs: number): ProbeTarget[] {
  if (!ctx.settings.enabled) return [];
  const endpoints = collectCandidateEndpoints(ctx.settings, ctx.keys, undefined, undefined, ctx.discoveredModels);
  const byProvider = new Map<ModelProviderId, ModelRouterKeyRecord[]>();
  for (const key of ctx.keys) {
    const list = byProvider.get(key.provider) ?? [];
    list.push(key);
    byProvider.set(key.provider, list);
  }
  const targets: ProbeTarget[] = [];
  const seen = new Set<string>();
  for (const endpoint of endpoints) {
    if (seen.has(endpoint.id)) continue;
    seen.add(endpoint.id);
    if (resolveEndpointOverride(ctx.settings.overrides, endpoint) === "block") continue;
    if (!force && ctx.breakers.getStatus(endpoint.provider).state === "open") continue;
    if (!force) {
      const last = ctx.endpointHealth.getLastProbedAtMs(endpoint.id);
      if (last !== null && nowMs - last < AUTO_ENDPOINT_PROBE_TTL_MS) continue;
    }
    const providerKeys = byProvider.get(endpoint.provider) ?? [];
    if (providerKeys.length === 0) continue;
    const ordered = orderKeysForProvider({
      keys: providerKeys,
      keyStates: ctx.keyStates,
      usage: ctx.usage,
      model: endpoint.model,
      paidPolicy: ctx.settings.paidPolicy,
      freeOnlyByKey: endpoint.freeOnlyByKey,
      endpointFreeTier: endpoint.freeTier,
      nowMs
    });
    const firstKey = ordered[0];
    if (!firstKey) continue;
    // Hard safety guard: never touch paid keys when paidPolicy === "never".
    if (ctx.settings.paidPolicy === "never" && isPaidBillingClass(firstKey.billingClass)) continue;
    targets.push({ endpoint, key: firstKey });
  }
  return targets;
}

export async function probeRouterEndpoints(
  ctx: ProbeEndpointsContext,
  options?: { force?: boolean | undefined; timeoutMs?: number | undefined; concurrency?: number | undefined; signal?: AbortSignal | undefined }
): Promise<ModelEndpointProbeResponse> {
  const startMs = ctx.now();
  const force = options?.force ?? false;
  const timeoutMs = Math.max(1_000, options?.timeoutMs ?? DEFAULT_ENDPOINT_PROBE_TIMEOUT_MS);
  const concurrency = Math.max(1, options?.concurrency ?? DEFAULT_ENDPOINT_PROBE_CONCURRENCY);
  const targets = collectTargets(ctx, force, startMs);

  const queue = [...targets];
  const workerCount = Math.min(concurrency, queue.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (queue.length > 0) {
        if (options?.signal?.aborted) break;
        const target = queue.shift();
        if (!target) break;
        const { endpoint, key } = target;
        let secret = "";
        try {
          secret = key.hasSecret ? await ctx.resolveSecret(key) : "";
        } catch (err) {
          const snap = ctx.endpointHealth.recordFailure({
            endpointId: endpoint.id,
            provider: endpoint.provider,
            model: endpoint.model,
            kind: "auth_invalid",
            errorMessage: maskSecrets(err instanceof Error ? err.message : String(err)),
            probed: true,
            attemptTimeoutMs: ctx.settings.attemptTimeoutMs,
            atMs: ctx.now()
          });
          await ctx.onHealthUpdate?.(snap);
          continue;
        }
        const attemptStart = ctx.now();
        try {
          const res = await invokeProviderEndpoint({
            endpoint,
            key,
            secret,
            request: {
              messages: [{ role: "user", content: "Reply OK" }],
              maxTokens: 8,
              timeoutMs,
              signal: options?.signal
            },
            fetchImpl: ctx.fetchImpl,
            consecutiveFailures: ctx.keyStates.get(key.keyId)?.consecutiveFailures ?? 0,
            now: ctx.now
          });
          ctx.breakers.recordSuccess(endpoint.provider);
          const snap = ctx.endpointHealth.recordSuccess({
            endpointId: endpoint.id,
            provider: endpoint.provider,
            model: endpoint.model,
            latencyMs: res.latencyMs,
            probed: true,
            attemptTimeoutMs: ctx.settings.attemptTimeoutMs,
            atMs: ctx.now()
          });
          await ctx.onHealthUpdate?.(snap);
        } catch (err) {
          const failMs = ctx.now();
          const latencyMs = Math.max(0, failMs - attemptStart);
          const secrets = secret ? [secret] : [];
          if (!(err instanceof ModelRouterProviderError)) {
            const snap = ctx.endpointHealth.recordFailure({
              endpointId: endpoint.id,
              provider: endpoint.provider,
              model: endpoint.model,
              kind: "transport",
              errorMessage: maskSecrets(err instanceof Error ? err.message : String(err), secrets).slice(0, 240),
              probed: true,
              latencyMs,
              attemptTimeoutMs: ctx.settings.attemptTimeoutMs,
              atMs: failMs
            });
            await ctx.onHealthUpdate?.(snap);
            continue;
          }
          const masked = maskSecrets(err.message, secrets).slice(0, 240);
          if (err.kind === "payload_too_large") {
            const snap = ctx.endpointHealth.recordPayloadTooLarge({
              endpointId: endpoint.id,
              provider: endpoint.provider,
              model: endpoint.model,
              estimatedInputTokens: 32,
              errorMessage: masked,
              attemptTimeoutMs: ctx.settings.attemptTimeoutMs,
              atMs: failMs
            });
            await ctx.onHealthUpdate?.(snap);
            continue;
          }
          if (err.keyLevelFailure) {
            await ctx.onKeyFailure(key, err, endpoint.model, secret, failMs);
          }
          const snap = ctx.endpointHealth.recordFailure({
            endpointId: endpoint.id,
            provider: endpoint.provider,
            model: endpoint.model,
            kind: err.kind,
            errorMessage: masked,
            probed: true,
            latencyMs,
            attemptTimeoutMs: ctx.settings.attemptTimeoutMs,
            atMs: failMs
          });
          await ctx.onHealthUpdate?.(snap);
        }
      }
    })
  );

  const doneMs = ctx.now();
  return {
    probedAtMs: doneMs,
    results: ctx.endpointHealth.getAll(ctx.settings.attemptTimeoutMs, doneMs)
  };
}
