import type { ModelKeyRouterMeta } from "@fluxiq/contracts/platform";
import { automationStudioLlmProviderLabel, getProviderCatalogEntry } from "../../../runtime/models/catalog/index.ts";
import type { SecretKeySummary } from "../types.ts";
import { secretKeyModelProvider } from "./model-key-provider.ts";
import type { SecretKeyCheckVerdict, SecretKeySavedKeyCheck } from "./saved-key-check.ts";

/** A refused write's answer: the provider's outcome as its code, and a sentence for a key that was never saved. */
export type ModelKeyCheckRefusal = { ok: false; error: string; errorCode: "provider_refused" | "no_credit" };

/** The go-ahead to store the value, and what to call once it is stored. */
export type ModelKeyCheckGoAhead = { ok: true; record(saved: SecretKeySummary): void };

/**
 * The free provider check of a model key's new value, run BEFORE the value is
 * stored (t950), on every write that gives a model key a value: create-key,
 * rotate-key, save-model-key and replace-model-key.
 */
export async function checkModelKeyBeforeSaving(
  check: SecretKeySavedKeyCheck | undefined,
  key: { kind: string; enabled: boolean; provider?: string | undefined },
  value: string,
  act: "save" | "replace",
  routerMeta?: ModelKeyRouterMeta
): Promise<ModelKeyCheckRefusal | ModelKeyCheckGoAhead> {
  const provider = check ? secretKeyModelProvider(key) : undefined;
  if (!check || !provider) return { ok: true, record: () => undefined };
  const entry = getProviderCatalogEntry(provider);
  if (entry.keyPolicy === "none" && !value.trim()) return { ok: true, record: () => undefined };
  let verdict: SecretKeyCheckVerdict;
  try {
    verdict = await check.probe({
      provider,
      value,
      ...(routerMeta?.baseUrl ? { baseUrl: routerMeta.baseUrl } : {}),
      ...(routerMeta?.accountId ? { accountId: routerMeta.accountId } : {}),
      ...(routerMeta?.apiKind ? { apiKind: routerMeta.apiKind } : {})
    });
  } catch (error) {
    // Nothing the provider said: the key is saved and reads as unreachable until a call says otherwise.
    console.warn(`The provider check of a model key failed (${error instanceof Error ? error.name : "non_error"}).`);
    verdict = { outcome: "provider_unreachable" };
  }
  const label = automationStudioLlmProviderLabel(provider);
  const unchanged = act === "save" ? "so it was not saved" : "so your key was not changed";
  if (verdict.outcome === "provider_refused") return { ok: false, errorCode: "provider_refused", error: `${label} did not accept this key, ${unchanged}. Check that it was copied in full.` };
  if (verdict.outcome === "no_credit") return { ok: false, errorCode: "no_credit", error: `${label} says the account behind this key has no credit left, ${unchanged}. Add credit with ${label}, or use another key.` };
  return { ok: true, record: (saved) => check.record({ id: saved.id, lastRotatedAtMs: saved.lastRotatedAtMs }, verdict) };
}
