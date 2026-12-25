// Key ordering and endpoint route planning (paidPolicy, priority, LRU, quotaGroup, freeOnly, overrides, 413 skip, sticky).

import {
  isModelProviderId,
  type EndpointOverrideMode,
  type KeyHealthStatus,
  type ModelBillingClass,
  type ModelPaidPolicy,
  type ModelProviderId,
  type ModelRouterEndpoint,
  type ModelRouterEndpointHealth,
  type ModelRouterKeySummary,
  type ModelRouterSettings
} from "@fluxiq/contracts/platform";
import { buildSuggestedRouterEndpoints, getProviderCatalogEntry } from "../catalog/index.ts";
import type { ProviderCircuitBreakers } from "./breaker.ts";
import type { ModelRouterKeyRecord, ModelRouterKeyState, ModelRouterUsageSnapshot } from "./types.ts";

export function isPaidBillingClass(billingClass: ModelBillingClass): boolean {
  return billingClass === "paid";
}

export function computeEffectiveKeyStatus(
  key: ModelRouterKeyRecord,
  state: ModelRouterKeyState | undefined,
  nowMs: number
): KeyHealthStatus {
  if (!key.enabled) return "disabled";
  if (!state) return "healthy";
  if (state.status === "auth_invalid") return "auth_invalid";
  if (state.status === "out_of_credits" && (state.outOfCreditsUntilMs === null || state.outOfCreditsUntilMs > nowMs)) {
    return "out_of_credits";
  }
  if (state.coolingUntilMs !== null && state.coolingUntilMs > nowMs) {
    return state.status === "rate_limited" ? "rate_limited" : "cooling";
  }
  return "healthy";
}

export function toRouterKeySummary(
  key: ModelRouterKeyRecord,
  state: ModelRouterKeyState | undefined,
  usage: ModelRouterUsageSnapshot | undefined,
  nowMs: number
): ModelRouterKeySummary {
  return {
    keyId: key.keyId,
    name: key.name,
    provider: key.provider,
    enabled: key.enabled,
    hasSecret: key.hasSecret,
    billingClass: key.billingClass,
    priority: key.priority,
    quotaGroup: key.quotaGroup,
    accountId: key.accountId,
    baseUrl: key.baseUrl,
    apiKind: key.apiKind,
    rpmLimit: key.rpmLimit,
    rpdLimit: key.rpdLimit,
    freeOnly: key.freeOnly,
    health: {
      status: computeEffectiveKeyStatus(key, state, nowMs),
      coolingUntilMs: state && state.coolingUntilMs !== null && state.coolingUntilMs > nowMs ? state.coolingUntilMs : null,
      outOfCreditsUntilMs: state && state.outOfCreditsUntilMs !== null && state.outOfCreditsUntilMs > nowMs ? state.outOfCreditsUntilMs : null,
      consecutiveFailures: state?.consecutiveFailures ?? 0,
      lastError: state?.lastError ?? null,
      lastUsedAtMs: state?.lastUsedAtMs ?? null,
      rpmUsed: usage?.rpmUsed ?? 0,
      rpdUsed: usage?.rpdUsed ?? 0,
      notInPlanModels: state
        ? Object.entries(state.notInPlanUntil).filter(([, exp]) => exp > nowMs).map(([model]) => model)
        : []
    },
    createdAtMs: key.createdAtMs,
    updatedAtMs: key.updatedAtMs
  };
}

export function resolveQuotaUsage(
  key: ModelRouterKeyRecord,
  allKeys: readonly ModelRouterKeyRecord[],
  usageMap: ReadonlyMap<string, ModelRouterUsageSnapshot>
): ModelRouterUsageSnapshot | undefined {
  if (!key.quotaGroup) return usageMap.get(key.keyId);
  let rpmUsed = 0;
  let rpdUsed = 0;
  for (const other of allKeys) {
    if (other.provider === key.provider && other.quotaGroup === key.quotaGroup) {
      const u = usageMap.get(other.keyId);
      if (u) {
        rpmUsed += u.rpmUsed;
        rpdUsed += u.rpdUsed;
      }
    }
  }
  return { rpmUsed, rpdUsed };
}

export function isKeyUsable(
  key: ModelRouterKeyRecord,
  state: ModelRouterKeyState | undefined,
  usage: ModelRouterUsageSnapshot | undefined,
  model: string,
  nowMs: number
): { usable: boolean; reason?: string } {
  if (!key.enabled) return { usable: false, reason: "disabled" };
  if (state?.status === "auth_invalid") return { usable: false, reason: "auth_invalid" };
  if (state?.status === "out_of_credits" && (state.outOfCreditsUntilMs === null || state.outOfCreditsUntilMs > nowMs)) {
    return { usable: false, reason: "out_of_credits" };
  }
  if (state?.coolingUntilMs != null && state.coolingUntilMs > nowMs) return { usable: false, reason: "cooling" };
  const notInPlanExp = state?.notInPlanUntil[model];
  if (notInPlanExp !== undefined && notInPlanExp > nowMs) return { usable: false, reason: "not_in_plan" };
  if (key.rpmLimit !== null && (usage?.rpmUsed ?? 0) >= key.rpmLimit) return { usable: false, reason: "rpm_exceeded" };
  if (key.rpdLimit !== null && (usage?.rpdUsed ?? 0) >= key.rpdLimit) return { usable: false, reason: "rpd_exceeded" };
  return { usable: true };
}

export function orderKeysForProvider(input: {
  keys: readonly ModelRouterKeyRecord[];
  keyStates: ReadonlyMap<string, ModelRouterKeyState>;
  usage: ReadonlyMap<string, ModelRouterUsageSnapshot>;
  model: string;
  paidPolicy: ModelPaidPolicy;
  freeOnlyByKey?: boolean | undefined;
  endpointFreeTier?: boolean | undefined;
  nowMs: number;
}): ModelRouterKeyRecord[] {
  const { keys, keyStates, usage, model, paidPolicy, freeOnlyByKey = false, endpointFreeTier = true, nowMs } = input;
  const eligible: ModelRouterKeyRecord[] = [];
  for (const key of keys) {
    const paid = isPaidBillingClass(key.billingClass);
    if (freeOnlyByKey && paid) continue;
    if (key.freeOnly && !endpointFreeTier && key.billingClass !== "local") continue;
    if (paidPolicy === "never" && paid) continue;
    if (paidPolicy === "premium" && !paid) continue;
    const effectiveUsage = resolveQuotaUsage(key, keys, usage);
    if (isKeyUsable(key, keyStates.get(key.keyId), effectiveUsage, model, nowMs).usable) {
      eligible.push(key);
    }
  }
  eligible.sort((a, b) => {
    const aPaid = isPaidBillingClass(a.billingClass) ? 1 : 0;
    const bPaid = isPaidBillingClass(b.billingClass) ? 1 : 0;
    if (paidPolicy === "on_free_exhaustion" && aPaid !== bPaid) return aPaid - bPaid;
    if (paidPolicy === "preferred" && aPaid !== bPaid) return bPaid - aPaid;
    if (a.priority !== b.priority) return a.priority - b.priority;
    const aSeq = keyStates.get(a.keyId)?.selectedSeq ?? 0;
    const bSeq = keyStates.get(b.keyId)?.selectedSeq ?? 0;
    if (aSeq !== bSeq) return aSeq - bSeq;
    if (a.createdAtMs !== b.createdAtMs) return a.createdAtMs - b.createdAtMs;
    return a.keyId.localeCompare(b.keyId);
  });
  return eligible;
}

export function resolveEndpointOverride(
  overrides: Readonly<Record<string, EndpointOverrideMode>>,
  endpoint: Pick<ModelRouterEndpoint, "id" | "provider">
): EndpointOverrideMode | null {
  return overrides[endpoint.id] ?? overrides[endpoint.provider] ?? null;
}

function parseProviderPrefix(model: string): { provider?: ModelProviderId; bareModel: string } {
  const slash = model.indexOf("/");
  if (slash > 0) {
    const prefix = model.slice(0, slash);
    if (isModelProviderId(prefix)) return { provider: prefix, bareModel: model.slice(slash + 1) };
  }
  return { bareModel: model };
}

export function collectCandidateEndpoints(
  settings: ModelRouterSettings,
  keys: readonly ModelRouterKeyRecord[],
  requestedModel?: string,
  providerHint?: ModelProviderId,
  discoveredModels?: ReadonlyMap<string, readonly string[]>
): ModelRouterEndpoint[] {
  const activeProviders = new Set<ModelProviderId>();
  for (const key of keys) {
    if (key.enabled) activeProviders.add(key.provider);
  }
  const buildFallbackFor = (providers: Iterable<ModelProviderId>): ModelRouterEndpoint[] => {
    const out: ModelRouterEndpoint[] = [];
    const seen = new Set<string>();
    const suggested = buildSuggestedRouterEndpoints(providers);
    const suggestedById = new Map(suggested.map((ep) => [ep.id, ep]));
    for (const providerId of providers) {
      const entry = getProviderCatalogEntry(providerId);
      const liveIds = discoveredModels?.get(providerId) ?? [];
      for (const modelId of liveIds) {
        const id = `${providerId}/${modelId}`;
        if (seen.has(id)) continue;
        seen.add(id);
        out.push(
          suggestedById.get(id) ?? {
            id,
            provider: providerId,
            model: modelId,
            freeTier: entry.supportsFreeTier,
            enabled: true
          }
        );
      }
      for (const ep of suggested) {
        if (ep.provider !== providerId || seen.has(ep.id)) continue;
        seen.add(ep.id);
        out.push(ep);
      }
    }
    return out;
  };
  let base: ModelRouterEndpoint[];
  if (settings.endpoints.length > 0) {
    const configured = new Set<ModelProviderId>(settings.endpoints.map((ep) => ep.provider));
    const missing = [...activeProviders].filter((p) => !configured.has(p));
    base = settings.endpoints.filter((ep) => ep.enabled !== false);
    if (missing.length > 0) base = [...base, ...buildFallbackFor(missing)];
  } else {
    base = buildFallbackFor(activeProviders);
  }
  if (!requestedModel) return base;
  const parsed = parseProviderPrefix(requestedModel);
  const exact = base.filter(
    (ep) =>
      ep.id === requestedModel ||
      (parsed.provider ? ep.provider === parsed.provider && ep.model === parsed.bareModel : ep.model === requestedModel)
  );
  if (exact.length > 0) {
    const exactIds = new Set(exact.map((ep) => ep.id));
    return [...exact, ...base.filter((ep) => !exactIds.has(ep.id))];
  }
  const inferred = parsed.provider ?? providerHint ?? (activeProviders.size === 1 ? [...activeProviders][0] : undefined);
  if (inferred && activeProviders.has(inferred)) {
    const entry = getProviderCatalogEntry(inferred);
    const adHoc: ModelRouterEndpoint = {
      id: `${inferred}/${parsed.bareModel}`,
      provider: inferred,
      model: parsed.bareModel,
      freeTier: entry.supportsFreeTier,
      enabled: true
    };
    return [adHoc, ...base];
  }
  return base;
}

export type PlannedRouteCandidate = {
  endpoint: ModelRouterEndpoint;
  keys: ModelRouterKeyRecord[];
  topKeyPaid: boolean;
  override: EndpointOverrideMode | null;
};

function healthTierRank(health: ModelRouterEndpointHealth | undefined): number {
  if (!health) return 0;
  if (health.status === "slow") return 1;
  if (health.status === "cooling") return 2;
  if (health.status === "failed") return 3;
  return 0;
}

function blendedPrice(ep: ModelRouterEndpoint): number {
  if (ep.freeTier && ep.inputUsdPerMillion === undefined && ep.outputUsdPerMillion === undefined) return 0;
  return (ep.inputUsdPerMillion ?? 0) + (ep.outputUsdPerMillion ?? 0);
}

export function planRoute(input: {
  settings: ModelRouterSettings;
  keys: readonly ModelRouterKeyRecord[];
  keyStates: ReadonlyMap<string, ModelRouterKeyState>;
  usage: ReadonlyMap<string, ModelRouterUsageSnapshot>;
  breakers: Pick<ProviderCircuitBreakers, "getStatus">;
  endpointHealth?: ReadonlyMap<string, ModelRouterEndpointHealth> | undefined;
  estimatedInputTokens?: number | undefined;
  requestedModel?: string | undefined;
  providerHint?: ModelProviderId | undefined;
  paidPolicyOverride?: ModelPaidPolicy | undefined;
  stickyEndpointId?: string | undefined;
  discoveredModels?: ReadonlyMap<string, readonly string[]> | undefined;
  nowMs: number;
}): PlannedRouteCandidate[] {
  const { settings, keys, keyStates, usage, breakers, endpointHealth, estimatedInputTokens, requestedModel, providerHint, stickyEndpointId, discoveredModels, nowMs } = input;
  if (!settings.enabled) return [];
  const effectivePaidPolicy = input.paidPolicyOverride ?? settings.paidPolicy;
  const endpoints = collectCandidateEndpoints(settings, keys, requestedModel, providerHint, discoveredModels);
  const parsedRequested = requestedModel ? parseProviderPrefix(requestedModel) : null;
  const keysByProvider = new Map<ModelProviderId, ModelRouterKeyRecord[]>();
  for (const key of keys) {
    const list = keysByProvider.get(key.provider) ?? [];
    list.push(key);
    keysByProvider.set(key.provider, list);
  }
  const candidates: PlannedRouteCandidate[] = [];
  for (const endpoint of endpoints) {
    const override = resolveEndpointOverride(settings.overrides, endpoint);
    if (override === "block") continue;
    if (breakers.getStatus(endpoint.provider).state === "open") continue;
    const providerKeys = keysByProvider.get(endpoint.provider) ?? [];
    if (providerKeys.length === 0) continue;
    const orderedKeys = orderKeysForProvider({
      keys: providerKeys,
      keyStates,
      usage,
      model: endpoint.model,
      paidPolicy: effectivePaidPolicy,
      freeOnlyByKey: endpoint.freeOnlyByKey,
      endpointFreeTier: endpoint.freeTier,
      nowMs
    });
    const firstKey = orderedKeys[0];
    if (!firstKey) continue;
    candidates.push({
      endpoint,
      keys: orderedKeys,
      topKeyPaid: isPaidBillingClass(firstKey.billingClass),
      override
    });
  }
  const forced = candidates.filter((c) => c.override === "force");
  let pool = forced.length > 0 ? forced : candidates;

  // Hard-skip endpoints whose learned HTTP 413 payload ceiling is below the estimated prompt size (unless forced).
  if (forced.length === 0 && estimatedInputTokens !== undefined && endpointHealth) {
    pool = pool.filter((c) => {
      const h = endpointHealth.get(c.endpoint.id);
      return h?.maxInputTokens == null || h.maxInputTokens >= estimatedInputTokens;
    });
  }

  // Skip cooling endpoints when non-cooling candidates remain.
  if (endpointHealth) {
    const notCooling = pool.filter((c) => {
      const h = endpointHealth.get(c.endpoint.id);
      return !h?.coolingUntilMs || h.coolingUntilMs <= nowMs;
    });
    if (notCooling.length > 0) pool = notCooling;
  }

  const isExact = (ep: ModelRouterEndpoint): boolean => {
    if (!requestedModel || !parsedRequested) return false;
    if (ep.id === requestedModel) return true;
    return parsedRequested.provider
      ? ep.provider === parsedRequested.provider && ep.model === parsedRequested.bareModel
      : ep.model === requestedModel;
  };

  pool.sort((a, b) => {
    const forceDiff = (a.override === "force" ? 0 : 1) - (b.override === "force" ? 0 : 1);
    if (forceDiff !== 0) return forceDiff;
    const aHealth = endpointHealth?.get(a.endpoint.id);
    const bHealth = endpointHealth?.get(b.endpoint.id);
    const healthDiff = healthTierRank(aHealth) - healthTierRank(bHealth);
    if (healthDiff !== 0) return healthDiff;
    const prefDiff = (a.override === "prefer" ? 0 : 1) - (b.override === "prefer" ? 0 : 1);
    if (prefDiff !== 0) return prefDiff;
    if (effectivePaidPolicy === "on_free_exhaustion" && a.topKeyPaid !== b.topKeyPaid) return a.topKeyPaid ? 1 : -1;
    if (effectivePaidPolicy === "preferred" && a.topKeyPaid !== b.topKeyPaid) return a.topKeyPaid ? -1 : 1;
    const reqDiff = (isExact(a.endpoint) ? 0 : 1) - (isExact(b.endpoint) ? 0 : 1);
    if (reqDiff !== 0) return reqDiff;
    if (settings.stickyEndpoints && stickyEndpointId) {
      const stickyDiff = (a.endpoint.id === stickyEndpointId ? 0 : 1) - (b.endpoint.id === stickyEndpointId ? 0 : 1);
      if (stickyDiff !== 0) return stickyDiff;
    }
    if (providerHint) {
      const hintDiff = (a.endpoint.provider === providerHint ? 0 : 1) - (b.endpoint.provider === providerHint ? 0 : 1);
      if (hintDiff !== 0) return hintDiff;
    }
    const aPrice = blendedPrice(a.endpoint);
    const bPrice = blendedPrice(b.endpoint);
    if ((a.topKeyPaid || b.topKeyPaid) && aPrice !== bPrice) {
      return settings.prefer === "most_capable" ? bPrice - aPrice : aPrice - bPrice;
    }
    const aLat = aHealth?.avgLatencyMs ?? null;
    const bLat = bHealth?.avgLatencyMs ?? null;
    if (aLat !== null && bLat !== null && aLat !== bLat) return aLat - bLat;
    if (aPrice !== bPrice) return settings.prefer === "most_capable" ? bPrice - aPrice : aPrice - bPrice;
    if (settings.prefer === "most_capable") {
      const ctxDiff = (b.endpoint.contextWindow ?? 0) - (a.endpoint.contextWindow ?? 0);
      if (ctxDiff !== 0) return ctxDiff;
    }
    return a.endpoint.id.localeCompare(b.endpoint.id);
  });

  return pool;
}
