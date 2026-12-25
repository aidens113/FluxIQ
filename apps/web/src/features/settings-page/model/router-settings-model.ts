import {
  PROVIDER_CATALOG,
  listProviderCatalogEntries,
  type ProviderCatalogEntry
} from "fluxiq/automation/llm-models";
import type { RouterStatusResponse } from "fluxiq/secret-keys";
import type { StatusTone } from "../../panel-kit";
import { resolveProviderCatalogId } from "./provider-models";

export type RouterSettings = RouterStatusResponse["settings"];
export type RouterKeySummary = RouterStatusResponse["keys"][number];
export type RouterKeyHealth = RouterKeySummary["health"];
export type RouterEndpoint = RouterSettings["endpoints"][number];
export type RouterEndpointHealth = RouterStatusResponse["endpointHealth"][number];
export type RouterCircuitBreaker = RouterStatusResponse["circuitBreakers"][number];
export type RouterRoleAssignment = NonNullable<RouterSettings["roleRoutes"][RouterRole]>;
export type RouterPaidPolicy = RouterSettings["paidPolicy"];
export type RouterPrefer = RouterSettings["prefer"];
export type RouterOverrideMode = RouterSettings["overrides"][string];
export type RouterOverrideChoice = "default" | RouterOverrideMode;
export type RouterRole = "assistant" | "builder" | "judge" | "teacher" | "goal_compiler";
export type RouterBillingClass = RouterKeySummary["billingClass"];
export type RouterApiKind = NonNullable<RouterKeySummary["apiKind"]>;
export type RouterKeyMeta = {
  priority?: number | undefined;
  billingClass?: RouterBillingClass | undefined;
  quotaGroup?: string | undefined;
  accountId?: string | undefined;
  baseUrl?: string | undefined;
  apiKind?: RouterApiKind | undefined;
  rpmLimit?: number | undefined;
  rpdLimit?: number | undefined;
  freeOnly?: boolean | undefined;
};

export const ROUTER_PAID_POLICY_OPTIONS: ReadonlyArray<{ value: RouterPaidPolicy; label: string }> = [
  { value: "never", label: "Never use paid (free & local only)" },
  { value: "on_free_exhaustion", label: "Fallback to paid when free is exhausted" },
  { value: "preferred", label: "Prefer paid endpoints" },
  { value: "premium", label: "Premium / strongest first" }
];

export const ROUTER_PREFER_OPTIONS: ReadonlyArray<{ value: RouterPrefer; label: string }> = [
  { value: "smallest_sufficient", label: "Smallest sufficient (free / fast first)" },
  { value: "most_capable", label: "Most capable (highest quality)" }
];

export const ROUTER_OVERRIDE_OPTIONS: ReadonlyArray<{ value: RouterOverrideChoice; label: string }> = [
  { value: "default", label: "Default" },
  { value: "force", label: "Force" },
  { value: "prefer", label: "Prefer" },
  { value: "block", label: "Block" }
];

export const ROUTER_ROLE_DEFINITIONS: ReadonlyArray<{ id: RouterRole; label: string; description: string }> = [
  { id: "assistant", label: "Assistant", description: "Interactive chat and questions" },
  { id: "builder", label: "Builder", description: "Building and editing Flows" },
  { id: "judge", label: "Judge", description: "Verifying run results" },
  { id: "teacher", label: "Teacher", description: "Resolving symbolic knowledge gaps" },
  { id: "goal_compiler", label: "Goal compiler", description: "Translating ambiguous plain-English goals" }
];

export const ROUTER_BILLING_CLASS_OPTIONS: ReadonlyArray<{ value: RouterBillingClass; label: string }> = [
  { value: "free", label: "Free tier" },
  { value: "paid", label: "Paid" },
  { value: "local", label: "Local" }
];

export const ROUTER_API_KIND_OPTIONS: ReadonlyArray<{ value: RouterApiKind; label: string }> = [
  { value: "openai_compatible", label: "OpenAI-compatible" },
  { value: "anthropic", label: "Anthropic Messages" },
  { value: "google_gemini", label: "Google Gemini" }
];

const GROUP_ORDER: ReadonlyArray<{ id: ProviderCatalogEntry["group"]; label: string }> = [
  { id: "cloud", label: "Cloud" },
  { id: "free_tier", label: "Free-tier" },
  { id: "local", label: "Local" },
  { id: "custom", label: "Custom" }
];

/** All 27 catalog providers grouped for selectors and catalog display. */
export function groupedCatalogProviders(): Array<{ id: ProviderCatalogEntry["group"]; label: string; entries: ProviderCatalogEntry[] }> {
  const all = listProviderCatalogEntries();
  return GROUP_ORDER.map((group) => ({
    id: group.id,
    label: group.label,
    entries: all.filter((entry) => entry.group === group.id)
  })).filter((group) => group.entries.length > 0);
}

/** Human badge tone and label for a key's router health state. */
export function keyHealthBadge(health: RouterKeyHealth | undefined, enabled: boolean): { tone: StatusTone; label: string } {
  if (!enabled || health?.status === "disabled") return { tone: "neutral", label: "Disabled" };
  switch (health?.status) {
    case "healthy":
      return { tone: "ok", label: "Healthy" };
    case "cooling":
      return { tone: "warn", label: "Cooling" };
    case "rate_limited":
      return { tone: "warn", label: "Rate limited" };
    case "out_of_credits":
      return { tone: "danger", label: "Out of credits" };
    case "auth_invalid":
      return { tone: "danger", label: "Auth invalid" };
    default:
      return { tone: "ok", label: "Turned on" };
  }
}

export function endpointHealthBadge(status: RouterEndpointHealth["status"]): { tone: StatusTone; label: string } {
  switch (status) {
    case "healthy":
      return { tone: "ok", label: "Healthy" };
    case "slow":
      return { tone: "warn", label: "Slow" };
    case "cooling":
      return { tone: "warn", label: "Cooling" };
    case "payload_limited":
      return { tone: "warn", label: "Payload limited" };
    case "failed":
      return { tone: "danger", label: "Failed" };
    case "untested":
      return { tone: "neutral", label: "Untested" };
  }
}

export function breakerBadge(state: RouterCircuitBreaker["state"]): { tone: StatusTone; label: string } {
  switch (state) {
    case "closed":
      return { tone: "ok", label: "Closed" };
    case "half_open":
      return { tone: "warn", label: "Half-open" };
    case "open":
      return { tone: "danger", label: "Open" };
  }
}

export function overrideForEndpoint(overrides: Readonly<Record<string, RouterOverrideMode>>, endpointId: string): RouterOverrideChoice {
  return overrides[endpointId] ?? "default";
}

export function withEndpointOverride(
  overrides: Readonly<Record<string, RouterOverrideMode>>,
  endpointId: string,
  mode: RouterOverrideChoice
): Record<string, RouterOverrideMode> {
  const next: Record<string, RouterOverrideMode> = { ...overrides };
  if (mode === "default") delete next[endpointId];
  else next[endpointId] = mode;
  return next;
}

export function withRoleRoute(
  roleRoutes: RouterSettings["roleRoutes"],
  role: RouterRole,
  patch: Partial<RouterRoleAssignment>
): RouterSettings["roleRoutes"] {
  const next: RouterSettings["roleRoutes"] = { ...roleRoutes };
  const merged: RouterRoleAssignment = { ...(next[role] ?? {}), ...patch };
  if (!merged.provider) delete merged.provider;
  if (!merged.model?.trim()) delete merged.model;
  else merged.model = merged.model.trim();
  if (!merged.endpointId?.trim()) delete merged.endpointId;
  else merged.endpointId = merged.endpointId.trim();
  if (!merged.paidPolicy) delete merged.paidPolicy;
  if (merged.provider && merged.model) merged.endpointId = `${merged.provider}/${merged.model}`;
  else delete merged.endpointId;
  if (Object.keys(merged).length === 0) delete next[role];
  else next[role] = merged;
  return next;
}

export function formatLatencyMs(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return "—";
  return `${Math.round(ms)} ms`;
}

/** Collects known endpoint rows combining health stats, configured endpoints, and discovered/suggested models for active keys. */
export function endpointRowsForStatus(status: RouterStatusResponse | null): Array<{
  endpointId: string;
  provider: string;
  providerLabel: string;
  model: string;
  health: RouterEndpointHealth | null;
}> {
  if (!status) return [];
  const byId = new Map<string, { endpointId: string; provider: string; providerLabel: string; model: string; health: RouterEndpointHealth | null }>();
  const add = (provider: string, model: string, endpointId: string, health: RouterEndpointHealth | null) => {
    const id = resolveProviderCatalogId(provider);
    const label = id ? PROVIDER_CATALOG[id].displayName : provider;
    const prev = byId.get(endpointId);
    byId.set(endpointId, { endpointId, provider, providerLabel: label, model, health: health ?? prev?.health ?? null });
  };
  for (const health of status.endpointHealth) {
    add(health.provider, health.model, health.endpointId, health);
  }
  for (const endpoint of status.settings.endpoints) {
    add(endpoint.provider, endpoint.model, endpoint.id, null);
  }
  const activeProviders = new Set(status.keys.filter((key) => key.enabled).map((key) => key.provider));
  for (const provider of activeProviders) {
    const discovered = status.discoveredModels[provider] ?? [];
    for (const model of discovered) {
      add(provider, model, `${provider}/${model}`, null);
    }
    const entry = PROVIDER_CATALOG[provider];
    if (entry) {
      for (const suggested of entry.suggestedModels) {
        add(provider, suggested.model, `${provider}/${suggested.model}`, null);
      }
    }
  }
  return [...byId.values()].sort((a, b) => a.endpointId.localeCompare(b.endpointId));
}
