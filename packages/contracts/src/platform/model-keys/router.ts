// Browser-pure contracts for FluxIQ Core's built-in multi-provider model router.
import {
  MODEL_API_KINDS,
  MODEL_BILLING_CLASSES,
  isModelProviderId,
  type ModelApiKind,
  type ModelBillingClass,
  type ModelProviderId
} from "./providers.ts";

export const MODEL_ROUTER_ROLES = ["assistant", "builder", "judge", "teacher", "goal_compiler"] as const;
export type ModelRouterRole = (typeof MODEL_ROUTER_ROLES)[number];

export const MODEL_PAID_POLICIES = ["never", "on_free_exhaustion", "preferred", "premium"] as const;
export type ModelPaidPolicy = (typeof MODEL_PAID_POLICIES)[number];

export const MODEL_ROUTING_PREFERS = ["smallest_sufficient", "most_capable"] as const;
export type ModelRoutingPrefer = (typeof MODEL_ROUTING_PREFERS)[number];

export const ENDPOINT_OVERRIDE_MODES = ["force", "prefer", "block"] as const;
export type EndpointOverrideMode = (typeof ENDPOINT_OVERRIDE_MODES)[number];

export type EndpointOverride = {
  /** Endpoint id (`<provider>/<model>`) or provider id. */
  target: string;
  mode: EndpointOverrideMode;
};

export const KEY_HEALTH_STATUSES = [
  "healthy",
  "cooling",
  "auth_invalid",
  "out_of_credits",
  "rate_limited",
  "disabled"
] as const;
export type KeyHealthStatus = (typeof KEY_HEALTH_STATUSES)[number];

export const ENDPOINT_HEALTH_STATUSES = [
  "healthy",
  "slow",
  "cooling",
  "payload_limited",
  "failed",
  "untested"
] as const;
export type EndpointHealthStatus = (typeof ENDPOINT_HEALTH_STATUSES)[number];

/** Optional router scheduling metadata stored under a Secret Key's `metadata.routerMeta`. */
export type ModelKeyRouterMeta = {
  priority?: number | undefined;
  billingClass?: ModelBillingClass | undefined;
  quotaGroup?: string | undefined;
  accountId?: string | undefined;
  baseUrl?: string | undefined;
  apiKind?: ModelApiKind | undefined;
  rpmLimit?: number | undefined;
  rpdLimit?: number | undefined;
  freeOnly?: boolean | undefined;
};

export type ModelRouterKeyHealth = {
  status: KeyHealthStatus;
  coolingUntilMs: number | null;
  outOfCreditsUntilMs: number | null;
  consecutiveFailures: number;
  lastError: string | null;
  lastUsedAtMs: number | null;
  rpmUsed: number;
  rpdUsed: number;
  notInPlanModels: string[];
};

export type ModelRouterKeySummary = {
  keyId: string;
  name: string;
  provider: ModelProviderId;
  enabled: boolean;
  hasSecret: boolean;
  billingClass: ModelBillingClass;
  priority: number;
  quotaGroup: string | null;
  accountId: string | null;
  baseUrl: string | null;
  apiKind: ModelApiKind | null;
  rpmLimit: number | null;
  rpdLimit: number | null;
  freeOnly: boolean;
  health: ModelRouterKeyHealth;
  createdAtMs: number;
  updatedAtMs: number;
};

export type ModelRouterEndpoint = {
  /** Canonical `<provider>/<model>` identifier. */
  id: string;
  provider: ModelProviderId;
  model: string;
  displayName?: string | undefined;
  freeTier: boolean;
  /** Free only when called with a `billingClass === "free"` key. */
  freeOnlyByKey?: boolean | undefined;
  inputUsdPerMillion?: number | undefined;
  outputUsdPerMillion?: number | undefined;
  contextWindow?: number | undefined;
  enabled: boolean;
};

export type ModelRouterEndpointHealth = {
  endpointId: string;
  provider: ModelProviderId;
  model: string;
  status: EndpointHealthStatus;
  avgLatencyMs: number | null;
  lastLatencyMs: number | null;
  successCount: number;
  failureCount: number;
  consecutiveFailures: number;
  coolingUntilMs: number | null;
  /** Learned input-token ceiling after HTTP 413 / TPM rejections so oversized requests skip immediately. */
  maxInputTokens: number | null;
  lastProbedAtMs: number | null;
  lastUsedAtMs: number | null;
  lastError: string | null;
};

export type ModelRouterCircuitBreakerStatus = {
  provider: ModelProviderId;
  state: "closed" | "open" | "half_open";
  failures: number;
  openUntilMs: number | null;
};

export type ModelRouterRoleAssignment = {
  endpointId?: string | undefined;
  provider?: ModelProviderId | undefined;
  model?: string | undefined;
  paidPolicy?: ModelPaidPolicy | undefined;
};

export type ModelRouterSettings = {
  enabled: boolean;
  paidPolicy: ModelPaidPolicy;
  prefer: ModelRoutingPrefer;
  stickyEndpoints: boolean;
  maxEndpointFallbacks: number;
  maxPaidAttempts: number;
  attemptTimeoutMs: number;
  autoProbe: boolean;
  overrides: Record<string, EndpointOverrideMode>;
  endpoints: ModelRouterEndpoint[];
  roleRoutes: Partial<Record<ModelRouterRole, ModelRouterRoleAssignment>>;
};

export type ModelRouterSettingsPatch = Partial<ModelRouterSettings>;

export type ModelRouterStatus = {
  settings: ModelRouterSettings;
  keys: ModelRouterKeySummary[];
  circuitBreakers: ModelRouterCircuitBreakerStatus[];
  endpointHealth: ModelRouterEndpointHealth[];
  discoveredModels: Record<string, string[]>;
  updatedAtMs: number;
};

export type ModelKeyProbeOutcome =
  | "answered"
  | "provider_refused"
  | "no_credit"
  | "rate_limited"
  | "provider_unreachable"
  | "skipped";

export type ModelKeyProbeResult = {
  keyId?: string | undefined;
  provider: ModelProviderId;
  ok: boolean;
  outcome: ModelKeyProbeOutcome;
  statusCode?: number | undefined;
  latencyMs: number;
  detail?: string | undefined;
  discoveredModels?: string[] | undefined;
  balanceAvailable?: boolean | undefined;
  cleared?: boolean | undefined;
};

export type ModelEndpointProbeResponse = {
  probedAtMs: number;
  results: ModelRouterEndpointHealth[];
};

export type DiscoveredModelEntry = {
  id: string;
  displayName?: string | undefined;
  contextWindow?: number | undefined;
  maxOutputTokens?: number | undefined;
  supportsTools?: boolean | undefined;
  freeTier?: boolean | undefined;
};

export type ModelDiscoveryResult = {
  provider: ModelProviderId;
  keyId?: string | undefined;
  ok: boolean;
  models: DiscoveredModelEntry[];
  excludedCount: number;
  error?: string | undefined;
  fetchedAtMs: number;
};

export const DEFAULT_MODEL_ROUTER_SETTINGS: ModelRouterSettings = Object.freeze({
  enabled: true,
  paidPolicy: "on_free_exhaustion",
  prefer: "smallest_sufficient",
  stickyEndpoints: true,
  maxEndpointFallbacks: 3,
  maxPaidAttempts: 2,
  attemptTimeoutMs: 25_000,
  autoProbe: false,
  overrides: Object.freeze({}),
  endpoints: Object.freeze([]) as unknown as ModelRouterEndpoint[],
  roleRoutes: Object.freeze({})
});

export function readModelKeyRouterMeta(value: unknown): ModelKeyRouterMeta | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const r = value as Record<string, unknown>;
  const out: ModelKeyRouterMeta = {};
  if (typeof r.priority === "number" && Number.isInteger(r.priority) && r.priority >= 0 && r.priority <= 1000) {
    out.priority = r.priority;
  }
  if (typeof r.billingClass === "string" && (MODEL_BILLING_CLASSES as readonly string[]).includes(r.billingClass)) {
    out.billingClass = r.billingClass as ModelBillingClass;
  }
  if (typeof r.quotaGroup === "string" && r.quotaGroup.trim()) out.quotaGroup = r.quotaGroup.trim();
  if (typeof r.accountId === "string" && r.accountId.trim()) out.accountId = r.accountId.trim();
  if (typeof r.baseUrl === "string" && r.baseUrl.trim()) out.baseUrl = r.baseUrl.trim();
  if (typeof r.apiKind === "string" && (MODEL_API_KINDS as readonly string[]).includes(r.apiKind)) {
    out.apiKind = r.apiKind as ModelApiKind;
  }
  if (typeof r.rpmLimit === "number" && Number.isInteger(r.rpmLimit) && r.rpmLimit > 0) out.rpmLimit = r.rpmLimit;
  if (typeof r.rpdLimit === "number" && Number.isInteger(r.rpdLimit) && r.rpdLimit > 0) out.rpdLimit = r.rpdLimit;
  if (typeof r.freeOnly === "boolean") out.freeOnly = r.freeOnly;
  return Object.keys(out).length > 0 ? out : undefined;
}

export function sanitizeModelRouterSettings(
  current: ModelRouterSettings,
  patch: ModelRouterSettingsPatch
): ModelRouterSettings {
  const overrides: Record<string, EndpointOverrideMode> = {};
  const rawOverrides = patch.overrides ?? current.overrides;
  for (const [target, mode] of Object.entries(rawOverrides)) {
    if (target.trim() && (ENDPOINT_OVERRIDE_MODES as readonly string[]).includes(mode)) {
      overrides[target.trim()] = mode;
    }
  }
  const roleRoutes: Partial<Record<ModelRouterRole, ModelRouterRoleAssignment>> = {};
  const rawRoles = patch.roleRoutes ?? current.roleRoutes;
  for (const role of MODEL_ROUTER_ROLES) {
    const entry = rawRoles[role];
    if (!entry || typeof entry !== "object") continue;
    const cleaned: ModelRouterRoleAssignment = {};
    if (typeof entry.endpointId === "string" && entry.endpointId.trim()) cleaned.endpointId = entry.endpointId.trim();
    if (isModelProviderId(entry.provider)) cleaned.provider = entry.provider;
    if (typeof entry.model === "string" && entry.model.trim()) cleaned.model = entry.model.trim();
    if (entry.paidPolicy && (MODEL_PAID_POLICIES as readonly string[]).includes(entry.paidPolicy)) {
      cleaned.paidPolicy = entry.paidPolicy;
    }
    if (Object.keys(cleaned).length > 0) roleRoutes[role] = cleaned;
  }
  const endpoints = (patch.endpoints ?? current.endpoints)
    .filter((ep) => ep && typeof ep.id === "string" && isModelProviderId(ep.provider) && typeof ep.model === "string" && ep.model.trim().length > 0)
    .map((ep) => ({
      id: ep.id.trim(),
      provider: ep.provider,
      model: ep.model.trim(),
      ...(typeof ep.displayName === "string" && ep.displayName.trim() ? { displayName: ep.displayName.trim() } : {}),
      freeTier: ep.freeTier === true,
      ...(ep.freeOnlyByKey === true ? { freeOnlyByKey: true } : {}),
      ...(typeof ep.inputUsdPerMillion === "number" && Number.isFinite(ep.inputUsdPerMillion) && ep.inputUsdPerMillion >= 0 ? { inputUsdPerMillion: ep.inputUsdPerMillion } : {}),
      ...(typeof ep.outputUsdPerMillion === "number" && Number.isFinite(ep.outputUsdPerMillion) && ep.outputUsdPerMillion >= 0 ? { outputUsdPerMillion: ep.outputUsdPerMillion } : {}),
      ...(typeof ep.contextWindow === "number" && Number.isInteger(ep.contextWindow) && ep.contextWindow > 0 ? { contextWindow: ep.contextWindow } : {}),
      enabled: ep.enabled !== false
    }));
  const paidPolicy = patch.paidPolicy && (MODEL_PAID_POLICIES as readonly string[]).includes(patch.paidPolicy)
    ? patch.paidPolicy
    : current.paidPolicy;
  const prefer = patch.prefer && (MODEL_ROUTING_PREFERS as readonly string[]).includes(patch.prefer)
    ? patch.prefer
    : current.prefer;
  const maxEndpointFallbacks = typeof patch.maxEndpointFallbacks === "number" && Number.isInteger(patch.maxEndpointFallbacks)
    ? Math.max(0, Math.min(20, patch.maxEndpointFallbacks))
    : current.maxEndpointFallbacks;
  const maxPaidAttempts = typeof patch.maxPaidAttempts === "number" && Number.isInteger(patch.maxPaidAttempts)
    ? Math.max(0, Math.min(10, patch.maxPaidAttempts))
    : current.maxPaidAttempts;
  const attemptTimeoutMs = typeof patch.attemptTimeoutMs === "number" && Number.isInteger(patch.attemptTimeoutMs)
    ? Math.max(3_000, Math.min(120_000, patch.attemptTimeoutMs))
    : current.attemptTimeoutMs;
  return {
    enabled: typeof patch.enabled === "boolean" ? patch.enabled : current.enabled,
    paidPolicy,
    prefer,
    stickyEndpoints: typeof patch.stickyEndpoints === "boolean" ? patch.stickyEndpoints : current.stickyEndpoints,
    maxEndpointFallbacks,
    maxPaidAttempts,
    attemptTimeoutMs,
    autoProbe: typeof patch.autoProbe === "boolean" ? patch.autoProbe : current.autoProbe,
    overrides,
    endpoints,
    roleRoutes
  };
}
