import {
  AUTOMATION_STUDIO_ANTHROPIC_MODELS,
  AUTOMATION_STUDIO_DEEPSEEK_MODELS,
  PROVIDER_CATALOG,
  isAutomationStudioLlmProviderId,
  listProviderCatalogEntries,
  type ProviderCatalogEntry
} from "fluxiq/automation/llm-models";

type CatalogProviderId = ProviderCatalogEntry["id"];

const NORMALIZED_PROVIDER_MAP: ReadonlyMap<string, CatalogProviderId> = (() => {
  const entries = listProviderCatalogEntries();
  const map = new Map<string, CatalogProviderId>();
  for (const entry of entries) {
    map.set(entry.id.replace(/[^a-z0-9]/g, ""), entry.id);
    map.set(entry.displayName.toLowerCase().replace(/[^a-z0-9]/g, ""), entry.id);
  }
  map.set("anthropic", "anthropic");
  map.set("anthropicclaude", "anthropic");
  map.set("googleaistudio", "google");
  map.set("googlegemini", "google");
  map.set("gemini", "google");
  map.set("ollama", "ollama");
  map.set("lmstudio", "lmstudio");
  map.set("llamacpp", "llamacpp");
  return map;
})();

/** Resolves a provider id or display label into Core's canonical 27-provider id. */
export function resolveProviderCatalogId(provider: string | undefined): CatalogProviderId | undefined {
  if (!provider) return undefined;
  const trimmed = provider.trim().toLowerCase();
  if (!trimmed) return undefined;
  if (isAutomationStudioLlmProviderId(trimmed)) return trimmed;
  return NORMALIZED_PROVIDER_MAP.get(trimmed.replace(/[^a-z0-9]/g, ""));
}

/** Returns Core's catalog entry for a provider id or label. */
export function providerCatalogEntryOf(provider: string | undefined): ProviderCatalogEntry | undefined {
  const id = resolveProviderCatalogId(provider);
  return id ? PROVIDER_CATALOG[id] : undefined;
}

/**
 * The models Core runs or has discovered for a key's provider: merges live discovered IDs with Core's
 * configured/suggested catalog models (deduplicated). Empty when the provider is unknown.
 */
export function modelsOfProvider(
  provider: string | undefined,
  discoveredModels?: Readonly<Record<string, readonly string[]>>
): readonly string[] {
  const id = resolveProviderCatalogId(provider);
  if (!id) return [];
  const base: readonly string[] =
    id === "anthropic"
      ? AUTOMATION_STUDIO_ANTHROPIC_MODELS
      : id === "deepseek"
        ? AUTOMATION_STUDIO_DEEPSEEK_MODELS
        : PROVIDER_CATALOG[id].suggestedModels.map((entry) => entry.model);
  const discovered = discoveredModels?.[id] ?? [];
  if (discovered.length === 0) return base;
  return [...new Set([...discovered, ...base])];
}
