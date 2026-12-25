import { providerCatalogEntryOf } from "./provider-models";
import type { RouterBillingClass, RouterKeyHealth, RouterKeyMeta, RouterKeySummary } from "./router-settings-model";
import type { SettingsKey } from "./types";

export type KeyRow = {
  id: string;
  name: string;
  provider: string;
  providerId?: string | undefined;
  requiresAccountId?: boolean | undefined;
  isLocalOrCustom?: boolean | undefined;
  status: "On" | "Off";
  isDefault: boolean;
  /** The signed-in person added it, so they may offer it to the workspace. */
  heldByYou: boolean;
  /** Its holder offered it to the workspace. */
  offered: boolean;
  /** Said only when the engine knows it; absent otherwise. */
  lastUsed?: string;
  billingClass?: RouterBillingClass | undefined;
  priority?: number | undefined;
  quotaGroup?: string | null | undefined;
  rpmLimit?: number | null | undefined;
  rpdLimit?: number | null | undefined;
  freeOnly?: boolean | undefined;
  health?: RouterKeyHealth | undefined;
  routerMeta?: RouterKeyMeta | undefined;
};

function readStoredRouterMeta(metadata: Readonly<Record<string, unknown>> | undefined): RouterKeyMeta | undefined {
  const raw = metadata?.routerMeta;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const out: RouterKeyMeta = {};
  if (typeof r.priority === "number" && Number.isInteger(r.priority)) out.priority = r.priority;
  if (r.billingClass === "free" || r.billingClass === "paid" || r.billingClass === "local") out.billingClass = r.billingClass;
  if (typeof r.quotaGroup === "string" && r.quotaGroup.trim()) out.quotaGroup = r.quotaGroup.trim();
  if (typeof r.accountId === "string" && r.accountId.trim()) out.accountId = r.accountId.trim();
  if (typeof r.baseUrl === "string" && r.baseUrl.trim()) out.baseUrl = r.baseUrl.trim();
  if (r.apiKind === "openai_compatible" || r.apiKind === "anthropic" || r.apiKind === "google_gemini") out.apiKind = r.apiKind;
  if (typeof r.rpmLimit === "number" && Number.isInteger(r.rpmLimit)) out.rpmLimit = r.rpmLimit;
  if (typeof r.rpdLimit === "number" && Number.isInteger(r.rpdLimit)) out.rpdLimit = r.rpdLimit;
  if (typeof r.freeOnly === "boolean") out.freeOnly = r.freeOnly;
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * The model keys, in the order given, as list rows. Only model keys (not custom
 * secrets) belong in AI keys. Merges live MeritRouter key health and scheduling metadata when supplied.
 */
export function keyRows(
  keys: readonly SettingsKey[],
  defaultKeyId: string | null,
  formatTime: (ms: number) => string,
  routerKeys?: readonly RouterKeySummary[]
): KeyRow[] {
  const models = keys.filter((key) => key.kind === "llm");
  const effective = models.find((key) => key.id === defaultKeyId && key.enabled) ?? models.find((key) => key.enabled);
  const byRouterKeyId = new Map<string, RouterKeySummary>((routerKeys ?? []).map((entry) => [entry.keyId, entry]));
  return models.map((key) => {
    const entry = providerCatalogEntryOf(key.provider);
    const routerKey = byRouterKeyId.get(key.id);
    const storedMeta = readStoredRouterMeta(key.metadata);
    const mergedMeta: RouterKeyMeta | undefined = routerKey
      ? {
        billingClass: routerKey.billingClass,
        priority: routerKey.priority,
        ...(routerKey.quotaGroup ? { quotaGroup: routerKey.quotaGroup } : {}),
        ...(routerKey.accountId ? { accountId: routerKey.accountId } : {}),
        ...(routerKey.baseUrl ? { baseUrl: routerKey.baseUrl } : {}),
        ...(routerKey.apiKind ? { apiKind: routerKey.apiKind } : {}),
        ...(routerKey.rpmLimit !== null ? { rpmLimit: routerKey.rpmLimit } : {}),
        ...(routerKey.rpdLimit !== null ? { rpdLimit: routerKey.rpdLimit } : {}),
        freeOnly: routerKey.freeOnly
      }
      : storedMeta;
    const isLocalOrCustom = entry ? entry.local || entry.id === "custom" : false;
    return {
      id: key.id,
      name: key.name,
      provider: entry?.displayName ?? (key.provider?.trim() || "Not set"),
      ...(entry ? { providerId: entry.id, requiresAccountId: entry.requiresAccountId, isLocalOrCustom } : {}),
      status: key.enabled ? "On" : "Off",
      isDefault: key.id === effective?.id,
      heldByYou: key.heldByYou === true,
      offered: key.offeredToWorkspace === true,
      ...(key.lastUsedAtMs ? { lastUsed: formatTime(key.lastUsedAtMs) } : {}),
      ...(routerKey ? {
        billingClass: routerKey.billingClass,
        priority: routerKey.priority,
        quotaGroup: routerKey.quotaGroup,
        rpmLimit: routerKey.rpmLimit,
        rpdLimit: routerKey.rpdLimit,
        freeOnly: routerKey.freeOnly,
        health: routerKey.health
      } : storedMeta?.billingClass ? { billingClass: storedMeta.billingClass } : {}),
      ...(mergedMeta ? { routerMeta: mergedMeta } : {})
    };
  });
}
