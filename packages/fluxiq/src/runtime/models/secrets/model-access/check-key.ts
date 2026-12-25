// Free, zero-token check of a model key across all 27 catalog providers (model listing + provider balance endpoints).
// The key is sent only in the request header; it is never logged, thrown, or included in a message.

import type { ModelApiKind, ModelProviderId } from "@fluxiq/contracts/platform";
import { getProviderCatalogEntry, automationStudioLlmProviderLabel } from "../../catalog/index.ts";
import { probeModelKey } from "../../router/index.ts";
import { automationStudioModelAccessRefusedMessage, automationStudioModelAccessUnreachableMessage } from "./state.ts";

export type AutomationStudioModelKeyCheckProvider = ModelProviderId;
export type AutomationStudioModelKeyCheckOutcome = "answered" | "provider_refused" | "no_credit" | "provider_unreachable";
export type AutomationStudioModelKeyCheckInput = {
  provider: AutomationStudioModelKeyCheckProvider;
  value: string;
  baseUrl?: string | null | undefined;
  accountId?: string | null | undefined;
  apiKind?: ModelApiKind | null | undefined;
  fetch?: typeof fetch | undefined;
  signal?: AbortSignal | undefined;
};
export type AutomationStudioModelKeyCheckResult = {
  outcome: AutomationStudioModelKeyCheckOutcome;
  message?: string;
  discoveredModels?: string[];
};

const CHECK_TIMEOUT_MS = 15_000;

/** Asks the provider whether the key works and its account has credit, without a billed completion call. */
export async function checkAutomationStudioModelKey(input: AutomationStudioModelKeyCheckInput): Promise<AutomationStudioModelKeyCheckResult> {
  const entry = getProviderCatalogEntry(input.provider);
  const label = automationStudioLlmProviderLabel(input.provider);
  const result = await probeModelKey({
    provider: entry,
    apiKey: input.value,
    baseUrl: input.baseUrl,
    accountId: input.accountId,
    apiKind: input.apiKind,
    fetchImpl: input.fetch ?? fetch,
    timeoutMs: CHECK_TIMEOUT_MS,
    signal: input.signal
  });
  if (result.ok) {
    return {
      outcome: "answered",
      ...(result.discoveredModels ? { discoveredModels: result.discoveredModels } : {})
    };
  }
  if (result.outcome === "provider_refused") {
    return { outcome: "provider_refused", message: automationStudioModelAccessRefusedMessage(input.provider) };
  }
  if (result.outcome === "no_credit") {
    return { outcome: "no_credit", message: `${label} says the account behind this key has no credit left.` };
  }
  if (result.outcome === "rate_limited") {
    // Key was accepted by auth (rate limit implies authentication succeeded); avoid falsely blocking saves.
    return { outcome: "answered", ...(result.discoveredModels ? { discoveredModels: result.discoveredModels } : {}) };
  }
  return { outcome: "provider_unreachable", message: automationStudioModelAccessUnreachableMessage(input.provider) };
}
