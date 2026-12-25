// Stateful orchestrator for FluxIQ Core's built-in MeritRouter engine.

import {
  DEFAULT_MODEL_ROUTER_SETTINGS,
  sanitizeModelRouterSettings,
  type ModelDiscoveryResult,
  type ModelEndpointProbeResponse,
  type ModelKeyProbeResult,
  type ModelProviderId,
  type ModelRouterSettings,
  type ModelRouterSettingsPatch,
  type ModelRouterStatus
} from "@fluxiq/contracts/platform";
import { getProviderCatalogEntry } from "../catalog/index.ts";
import { ProviderCircuitBreakers, type ProviderCircuitBreakersOptions } from "./breaker.ts";
import { discoverProviderModels } from "./discovery.ts";
import { EndpointHealthTracker } from "./endpoint-health.ts";
import { ModelRouterProviderError } from "./errors.ts";
import { probeRouterEndpoints } from "./endpoint-probe.ts";
import { applyKeyFailureToState, executeRoutedCompletion } from "./executor.ts";
import { probeModelKey } from "./key-probe.ts";
import { resolveRoleRouting } from "./role-routing.ts";
import { toRouterKeySummary } from "./selector.ts";
import type {
  DiscoverModelsInput,
  ModelRouterCompleteRequest,
  ModelRouterCompleteResponse,
  ModelRouterKeyRecord,
  ModelRouterKeySourcePort,
  ModelRouterKeyState,
  ModelRouterPersistencePort,
  ModelRouterService,
  ModelRouterUsageRecord,
  ModelRouterUsageSnapshot,
  ProbeEndpointsInput,
  ProbeKeyInput
} from "./types.ts";

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * 60_000;

export type CreateModelRouterServiceOptions = {
  keySource: ModelRouterKeySourcePort;
  persistence?: ModelRouterPersistencePort | undefined;
  /** Optional workspace/user default model choice (e.g. from Settings `#assistant-model`) used when no explicit model or role override is set. */
  resolveDefaultChoice?: (() => Promise<{ provider: ModelProviderId; model: string } | null>) | undefined;
  fetchImpl?: typeof fetch | undefined;
  now?: (() => number) | undefined;
  sleep?: ((ms: number) => Promise<void>) | undefined;
  breakerOptions?: ProviderCircuitBreakersOptions | undefined;
};

function defaultKeyState(keyId: string, nowMs: number): ModelRouterKeyState {
  return {
    keyId,
    status: "healthy",
    coolingUntilMs: null,
    outOfCreditsUntilMs: null,
    consecutiveFailures: 0,
    lastError: null,
    lastUsedAtMs: null,
    selectedSeq: 0,
    notInPlanUntil: {},
    updatedAtMs: nowMs
  };
}

export function createModelRouterService(options: CreateModelRouterServiceOptions): ModelRouterService {
  const now = options.now ?? (() => Date.now());
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const breakers = new ProviderCircuitBreakers({ ...(options.breakerOptions ?? {}), now });
  const endpointHealth = new EndpointHealthTracker(now);
  const stickyByKey = new Map<string, string>();
  const keyStates = new Map<string, ModelRouterKeyState>();
  const usageLog = new Map<string, number[]>();
  const discoveredModels = new Map<string, string[]>();
  let settings: ModelRouterSettings = sanitizeModelRouterSettings(DEFAULT_MODEL_ROUTER_SETTINGS, {});
  let settingsUpdatedAtMs = 0;
  let seqCounter = 0;
  let loadPromise: Promise<void> | undefined;
  let probeInFlight: Promise<ModelEndpointProbeResponse> | null = null;

  const ensureLoaded = (): Promise<void> => {
    loadPromise ??= (async () => {
      const persisted = await options.persistence?.load();
      if (!persisted) return;
      if (persisted.settings) settings = sanitizeModelRouterSettings(DEFAULT_MODEL_ROUTER_SETTINGS, persisted.settings);
      if (typeof persisted.settingsUpdatedAtMs === "number") settingsUpdatedAtMs = persisted.settingsUpdatedAtMs;
      if (persisted.keyStates) {
        for (const ks of persisted.keyStates) {
          keyStates.set(ks.keyId, ks);
          if (ks.selectedSeq > seqCounter) seqCounter = ks.selectedSeq;
        }
      }
      if (persisted.endpointHealth) endpointHealth.hydrate(persisted.endpointHealth);
      if (persisted.discoveredModels) {
        for (const [provider, list] of Object.entries(persisted.discoveredModels)) {
          discoveredModels.set(provider, [...list]);
        }
      }
    })();
    return loadPromise;
  };

  const getKeyState = (keyId: string): ModelRouterKeyState => {
    const existing = keyStates.get(keyId);
    if (existing) return existing;
    const fresh = defaultKeyState(keyId, now());
    keyStates.set(keyId, fresh);
    return fresh;
  };

  const saveKeyState = async (state: ModelRouterKeyState): Promise<void> => {
    keyStates.set(state.keyId, state);
    await options.persistence?.saveKeyState(state);
  };

  const bumpSelectedSeq = (keyId: string, nowMs: number): void => {
    seqCounter += 1;
    const state = getKeyState(keyId);
    state.selectedSeq = seqCounter;
    state.updatedAtMs = nowMs;
  };

  const getUsageMap = (nowMs: number): Map<string, ModelRouterUsageSnapshot> => {
    const out = new Map<string, ModelRouterUsageSnapshot>();
    const dayCutoff = nowMs - DAY_MS;
    const minuteCutoff = nowMs - MINUTE_MS;
    for (const [keyId, timestamps] of usageLog) {
      const pruned = timestamps.filter((ts) => ts >= dayCutoff);
      if (pruned.length === 0) {
        usageLog.delete(keyId);
        continue;
      }
      if (pruned.length !== timestamps.length) usageLog.set(keyId, pruned);
      let rpmUsed = 0;
      for (const ts of pruned) {
        if (ts >= minuteCutoff) rpmUsed += 1;
      }
      out.set(keyId, { rpmUsed, rpdUsed: pruned.length });
    }
    return out;
  };

  const recordUsage = async (entry: ModelRouterUsageRecord): Promise<void> => {
    const list = usageLog.get(entry.keyId) ?? [];
    list.push(entry.atMs);
    usageLog.set(entry.keyId, list);
    await options.persistence?.recordUsage?.(entry);
  };

  const findKey = async (keyId: string | undefined): Promise<ModelRouterKeyRecord | undefined> => {
    if (!keyId) return undefined;
    const keys = await options.keySource.listKeys();
    return keys.find((k) => k.keyId === keyId);
  };

  const getStatus = async (): Promise<ModelRouterStatus> => {
    await ensureLoaded();
    const ts = now();
    const keys = await options.keySource.listKeys();
    const usage = getUsageMap(ts);
    const modelsRecord: Record<string, string[]> = {};
    for (const [provider, ids] of discoveredModels) modelsRecord[provider] = [...ids];
    return {
      settings,
      keys: keys.map((key) => toRouterKeySummary(key, keyStates.get(key.keyId), usage.get(key.keyId), ts)),
      circuitBreakers: breakers.getAll(),
      endpointHealth: endpointHealth.getAll(settings.attemptTimeoutMs, ts),
      discoveredModels: modelsRecord,
      updatedAtMs: settingsUpdatedAtMs || ts
    };
  };

  const updateSettings = async (patch: ModelRouterSettingsPatch): Promise<ModelRouterStatus> => {
    await ensureLoaded();
    settings = sanitizeModelRouterSettings(settings, patch);
    settingsUpdatedAtMs = now();
    await options.persistence?.saveSettings(settings, settingsUpdatedAtMs);
    return getStatus();
  };

  const probeKey = async (input: ProbeKeyInput): Promise<ModelKeyProbeResult> => {
    await ensureLoaded();
    const stored = await findKey(input.keyId);
    const providerId = input.provider ?? stored?.provider;
    if (!providerId) {
      return { provider: "custom", ok: false, outcome: "skipped", latencyMs: 0, detail: "A provider or valid keyId is required." };
    }
    const entry = getProviderCatalogEntry(providerId);
    const apiKey = input.apiKey !== undefined
      ? input.apiKey
      : stored && stored.hasSecret
        ? await options.keySource.resolveSecret(stored)
        : null;
    const result = await probeModelKey({
      provider: entry,
      keyId: stored?.keyId ?? input.keyId,
      apiKey,
      baseUrl: input.baseUrl ?? stored?.baseUrl,
      accountId: input.accountId ?? stored?.accountId,
      apiKind: input.apiKind ?? stored?.apiKind,
      fetchImpl,
      timeoutMs: input.timeoutMs,
      signal: input.signal,
      now
    });

    if (result.ok && result.discoveredModels && result.discoveredModels.length > 0) {
      discoveredModels.set(providerId, [...result.discoveredModels]);
      await options.persistence?.saveDiscoveredModels(providerId, result.discoveredModels, now());
    }

    if (stored) {
      const prev = getKeyState(stored.keyId);
      if (result.ok) {
        const cleared = prev.status === "auth_invalid" || prev.status === "out_of_credits" || prev.status === "cooling";
        if (cleared) {
          await saveKeyState({ ...defaultKeyState(stored.keyId, now()), selectedSeq: prev.selectedSeq });
        }
        return { ...result, cleared };
      }
      if (result.outcome === "provider_refused" || result.outcome === "no_credit" || result.outcome === "rate_limited") {
        const kind = result.outcome === "provider_refused" ? "auth_invalid" : result.outcome === "no_credit" ? "out_of_credits" : "rate_limited";
        const err = new ModelRouterProviderError(kind, result.detail ?? result.outcome, {
          provider: providerId,
          ...(result.statusCode !== undefined ? { statusCode: result.statusCode } : {})
        });
        await saveKeyState(applyKeyFailureToState(prev, err, entry.suggestedModels[0]?.model ?? "default", apiKey ?? "", now()));
      }
    }
    return result;
  };

  const discoverModels = async (input: DiscoverModelsInput): Promise<ModelDiscoveryResult> => {
    await ensureLoaded();
    const stored = await findKey(input.keyId);
    const providerId: ModelProviderId = input.provider;
    const entry = getProviderCatalogEntry(providerId);
    const apiKey = input.apiKey !== undefined
      ? input.apiKey
      : stored && stored.hasSecret
        ? await options.keySource.resolveSecret(stored)
        : null;
    const result = await discoverProviderModels({
      provider: entry,
      apiKey,
      baseUrl: input.baseUrl ?? stored?.baseUrl,
      accountId: input.accountId ?? stored?.accountId,
      keyId: stored?.keyId ?? input.keyId,
      fetchImpl,
      timeoutMs: input.timeoutMs,
      signal: input.signal,
      now
    });
    if (result.ok) {
      const ids = result.models.map((m) => m.id);
      discoveredModels.set(providerId, ids);
      await options.persistence?.saveDiscoveredModels(providerId, ids, result.fetchedAtMs);
    }
    return result;
  };

  const probeEndpoints = async (input?: ProbeEndpointsInput): Promise<ModelEndpointProbeResponse> => {
    await ensureLoaded();
    if (!input?.force && probeInFlight) return probeInFlight;
    const keys = await options.keySource.listKeys();
    const run = probeRouterEndpoints(
      {
        settings,
        keys,
        keyStates,
        usage: getUsageMap(now()),
        breakers,
        endpointHealth,
        discoveredModels,
        resolveSecret: options.keySource.resolveSecret,
        onKeyFailure: async (key, err, model, secret, atMs) => {
          await saveKeyState(applyKeyFailureToState(getKeyState(key.keyId), err, model, secret, atMs));
        },
        onHealthUpdate: options.persistence ? (health) => options.persistence!.saveEndpointHealth(health) : undefined,
        fetchImpl,
        now
      },
      input
    )
      .then((res) => {
        stickyByKey.clear();
        return res;
      })
      .finally(() => {
        if (probeInFlight === run) probeInFlight = null;
      });
    probeInFlight = run;
    return run;
  };

  const complete = async (request: ModelRouterCompleteRequest): Promise<ModelRouterCompleteResponse> => {
    await ensureLoaded();
    let resolved = resolveRoleRouting(request.role, settings, {
      model: request.model,
      providerHint: request.providerHint,
      paidPolicyOverride: request.paidPolicyOverride,
      stickyKey: request.stickyKey
    });
    if (!resolved.requestedModel && options.resolveDefaultChoice) {
      const choice = await options.resolveDefaultChoice();
      if (choice && choice.model.trim()) {
        resolved = {
          ...resolved,
          requestedModel: `${choice.provider}/${choice.model.trim()}`,
          providerHint: resolved.providerHint ?? choice.provider
        };
      }
    }
    return executeRoutedCompletion(
      {
        settings,
        listKeys: options.keySource.listKeys,
        getKeyState,
        listKeyStates: () => keyStates,
        saveKeyState,
        bumpSelectedSeq,
        getUsageMap,
        recordUsage,
        breakers,
        endpointHealth,
        onHealthUpdate: options.persistence ? (health) => options.persistence!.saveEndpointHealth(health) : undefined,
        stickyByKey,
        discoveredModels,
        resolveSecret: options.keySource.resolveSecret,
        fetchImpl,
        now,
        sleep: options.sleep
      },
      request,
      resolved
    );
  };

  const recordDiscoveredModels = async (
    provider: ModelProviderId,
    models: readonly string[],
    fetchedAtMs?: number
  ): Promise<void> => {
    await ensureLoaded();
    const cleaned = [...new Set(models.map((m) => m.trim()).filter(Boolean))];
    if (cleaned.length === 0) return;
    discoveredModels.set(provider, cleaned);
    await options.persistence?.saveDiscoveredModels(provider, cleaned, fetchedAtMs ?? now());
  };

  const resetKeyHealth = async (keyId: string): Promise<void> => {
    await ensureLoaded();
    const stored = await findKey(keyId);
    const prev = getKeyState(keyId);
    await saveKeyState({ ...defaultKeyState(keyId, now()), selectedSeq: prev.selectedSeq });
    if (stored) {
      breakers.reset(stored.provider);
      endpointHealth.resetProvider(stored.provider);
    }
  };

  const collectSecretsForRedaction = async (): Promise<string[]> => {
    const secrets: string[] = [];
    const keys = await options.keySource.listKeys();
    for (const key of keys) {
      if (!key.hasSecret) continue;
      try {
        const value = await options.keySource.resolveSecret(key);
        if (value) secrets.push(value);
      } catch {
        /* best-effort: unreadable key skipped during redaction collection */
      }
    }
    return secrets;
  };

  return {
    complete,
    getStatus,
    updateSettings,
    probeKey,
    probeEndpoints,
    discoverModels,
    recordDiscoveredModels,
    resetKeyHealth,
    collectSecretsForRedaction
  };
}
