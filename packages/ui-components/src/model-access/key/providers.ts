// All 26 MeritRouter built-in providers plus `custom` (27 total), matching
// `packages/fluxiq/src/runtime/models/catalog/provider-catalog.ts` verbatim so browser bundles
// stay standalone and never depend on stale dist outputs. Anthropic (Claude) is first and default.

export type ModelKeyProviderGroup = "cloud" | "free_tier" | "local" | "custom";
export type ModelKeyPolicy = "required" | "optional" | "none";
export type ModelKeyApiKind = "openai_compatible" | "anthropic" | "google_gemini";
export type ModelKeyBillingClass = "free" | "paid" | "local";

/** Optional router metadata sent alongside a saved key (never a secret value). */
export type ModelKeyRouterMetaInput = {
  priority?: number | undefined;
  billingClass?: ModelKeyBillingClass | undefined;
  quotaGroup?: string | undefined;
  accountId?: string | undefined;
  baseUrl?: string | undefined;
  apiKind?: ModelKeyApiKind | undefined;
  rpmLimit?: number | undefined;
  rpdLimit?: number | undefined;
  freeOnly?: boolean | undefined;
};

/** One provider in the form's list. `name` is how sentences say it, `label` how the list says it. */
export type ModelKeyProvider = {
  id: string;
  name: string;
  label: string;
  keyUrl: string;
  group?: ModelKeyProviderGroup;
  keyPolicy?: ModelKeyPolicy;
  local?: boolean;
  requiresAccountId?: boolean;
  supportsFreeTier?: boolean;
  defaultBaseUrl?: string;
  apiKind?: ModelKeyApiKind;
};

export const MODEL_KEY_PROVIDER_GROUPS: ReadonlyArray<{ id: ModelKeyProviderGroup; label: string }> = [
  { id: "cloud", label: "Cloud" },
  { id: "free_tier", label: "Free-tier" },
  { id: "local", label: "Local" },
  { id: "custom", label: "Custom" }
];

/** All 27 supported providers grouped across Cloud, Free-tier, Local, and Custom. Anthropic (Claude) is first and default. */
export const defaultModelKeyProviders: readonly ModelKeyProvider[] = [
  // Cloud
  { id: "anthropic", name: "Anthropic", label: "Anthropic (Claude)", keyUrl: "https://console.anthropic.com/settings/keys", group: "cloud", keyPolicy: "required", local: false, requiresAccountId: false, supportsFreeTier: false, defaultBaseUrl: "https://api.anthropic.com/v1", apiKind: "anthropic" },
  { id: "openai", name: "OpenAI", label: "OpenAI", keyUrl: "https://platform.openai.com/api-keys", group: "cloud", keyPolicy: "required", local: false, requiresAccountId: false, supportsFreeTier: false, defaultBaseUrl: "https://api.openai.com/v1", apiKind: "openai_compatible" },
  { id: "deepseek", name: "DeepSeek", label: "DeepSeek", keyUrl: "https://platform.deepseek.com/api_keys", group: "cloud", keyPolicy: "required", local: false, requiresAccountId: false, supportsFreeTier: false, defaultBaseUrl: "https://api.deepseek.com", apiKind: "openai_compatible" },
  { id: "xai", name: "xAI", label: "xAI (Grok)", keyUrl: "https://console.x.ai/", group: "cloud", keyPolicy: "required", local: false, requiresAccountId: false, supportsFreeTier: false, defaultBaseUrl: "https://api.x.ai/v1", apiKind: "openai_compatible" },
  { id: "together", name: "Together AI", label: "Together AI", keyUrl: "https://api.together.ai/settings/api-keys", group: "cloud", keyPolicy: "required", local: false, requiresAccountId: false, supportsFreeTier: true, defaultBaseUrl: "https://api.together.ai/v1", apiKind: "openai_compatible" },
  { id: "fireworks", name: "Fireworks AI", label: "Fireworks AI", keyUrl: "https://fireworks.ai/account/api-keys", group: "cloud", keyPolicy: "required", local: false, requiresAccountId: false, supportsFreeTier: false, defaultBaseUrl: "https://api.fireworks.ai/inference/v1", apiKind: "openai_compatible" },
  { id: "perplexity", name: "Perplexity", label: "Perplexity", keyUrl: "https://www.perplexity.ai/settings/api", group: "cloud", keyPolicy: "required", local: false, requiresAccountId: false, supportsFreeTier: false, defaultBaseUrl: "https://api.perplexity.ai", apiKind: "openai_compatible" },
  { id: "deepinfra", name: "DeepInfra", label: "DeepInfra", keyUrl: "https://deepinfra.com/dash/api_keys", group: "cloud", keyPolicy: "required", local: false, requiresAccountId: false, supportsFreeTier: false, defaultBaseUrl: "https://api.deepinfra.com/v1/openai", apiKind: "openai_compatible" },
  { id: "nebius", name: "Nebius", label: "Nebius Token Factory", keyUrl: "https://studio.nebius.com/settings/api-keys", group: "cloud", keyPolicy: "required", local: false, requiresAccountId: false, supportsFreeTier: false, defaultBaseUrl: "https://api.tokenfactory.nebius.com/v1", apiKind: "openai_compatible" },
  { id: "novita", name: "Novita AI", label: "Novita AI", keyUrl: "https://novita.ai/settings/key-management", group: "cloud", keyPolicy: "required", local: false, requiresAccountId: false, supportsFreeTier: false, defaultBaseUrl: "https://api.novita.ai/v3/openai", apiKind: "openai_compatible" },
  { id: "hyperbolic", name: "Hyperbolic", label: "Hyperbolic", keyUrl: "https://app.hyperbolic.xyz/settings", group: "cloud", keyPolicy: "required", local: false, requiresAccountId: false, supportsFreeTier: false, defaultBaseUrl: "https://api.hyperbolic.xyz/v1", apiKind: "openai_compatible" },
  // Free-tier
  { id: "google", name: "Google AI Studio", label: "Google AI Studio (Gemini)", keyUrl: "https://aistudio.google.com/apikey", group: "free_tier", keyPolicy: "required", local: false, requiresAccountId: false, supportsFreeTier: true, defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", apiKind: "openai_compatible" },
  { id: "openrouter", name: "OpenRouter", label: "OpenRouter", keyUrl: "https://openrouter.ai/keys", group: "free_tier", keyPolicy: "required", local: false, requiresAccountId: false, supportsFreeTier: true, defaultBaseUrl: "https://openrouter.ai/api/v1", apiKind: "openai_compatible" },
  { id: "mistral", name: "Mistral AI", label: "Mistral AI", keyUrl: "https://console.mistral.ai/api-keys", group: "free_tier", keyPolicy: "required", local: false, requiresAccountId: false, supportsFreeTier: true, defaultBaseUrl: "https://api.mistral.ai/v1", apiKind: "openai_compatible" },
  { id: "groq", name: "Groq", label: "Groq", keyUrl: "https://console.groq.com/keys", group: "free_tier", keyPolicy: "required", local: false, requiresAccountId: false, supportsFreeTier: true, defaultBaseUrl: "https://api.groq.com/openai/v1", apiKind: "openai_compatible" },
  { id: "cerebras", name: "Cerebras", label: "Cerebras", keyUrl: "https://cloud.cerebras.ai/", group: "free_tier", keyPolicy: "required", local: false, requiresAccountId: false, supportsFreeTier: true, defaultBaseUrl: "https://api.cerebras.ai/v1", apiKind: "openai_compatible" },
  { id: "sambanova", name: "SambaNova Cloud", label: "SambaNova Cloud", keyUrl: "https://cloud.sambanova.ai/apis", group: "free_tier", keyPolicy: "required", local: false, requiresAccountId: false, supportsFreeTier: true, defaultBaseUrl: "https://api.sambanova.ai/v1", apiKind: "openai_compatible" },
  { id: "cohere", name: "Cohere", label: "Cohere", keyUrl: "https://dashboard.cohere.com/api-keys", group: "free_tier", keyPolicy: "required", local: false, requiresAccountId: false, supportsFreeTier: true, defaultBaseUrl: "https://api.cohere.ai/compatibility/v1", apiKind: "openai_compatible" },
  { id: "nvidia", name: "NVIDIA", label: "NVIDIA", keyUrl: "https://build.nvidia.com/settings/api-keys", group: "free_tier", keyPolicy: "required", local: false, requiresAccountId: false, supportsFreeTier: true, defaultBaseUrl: "https://integrate.api.nvidia.com/v1", apiKind: "openai_compatible" },
  { id: "cloudflare", name: "Cloudflare Workers AI", label: "Cloudflare Workers AI", keyUrl: "https://dash.cloudflare.com/profile/api-tokens", group: "free_tier", keyPolicy: "required", local: false, requiresAccountId: true, supportsFreeTier: true, defaultBaseUrl: "https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1", apiKind: "openai_compatible" },
  { id: "huggingface", name: "Hugging Face", label: "Hugging Face Inference Providers", keyUrl: "https://huggingface.co/settings/tokens", group: "free_tier", keyPolicy: "required", local: false, requiresAccountId: false, supportsFreeTier: true, defaultBaseUrl: "https://router.huggingface.co/v1", apiKind: "openai_compatible" },
  { id: "github", name: "GitHub Models", label: "GitHub Models", keyUrl: "https://github.com/settings/tokens", group: "free_tier", keyPolicy: "required", local: false, requiresAccountId: false, supportsFreeTier: true, defaultBaseUrl: "https://models.inference.ai.azure.com", apiKind: "openai_compatible" },
  { id: "ollama_cloud", name: "Ollama Cloud", label: "Ollama Cloud", keyUrl: "https://ollama.com/settings/keys", group: "free_tier", keyPolicy: "required", local: false, requiresAccountId: false, supportsFreeTier: true, defaultBaseUrl: "https://ollama.com/v1", apiKind: "openai_compatible" },
  // Local
  { id: "ollama", name: "Ollama", label: "Ollama (local)", keyUrl: "", group: "local", keyPolicy: "none", local: true, requiresAccountId: false, supportsFreeTier: true, defaultBaseUrl: "http://127.0.0.1:11434/v1", apiKind: "openai_compatible" },
  { id: "lmstudio", name: "LM Studio", label: "LM Studio (local)", keyUrl: "", group: "local", keyPolicy: "optional", local: true, requiresAccountId: false, supportsFreeTier: true, defaultBaseUrl: "http://127.0.0.1:1234/v1", apiKind: "openai_compatible" },
  { id: "llamacpp", name: "llama.cpp", label: "llama.cpp server", keyUrl: "", group: "local", keyPolicy: "optional", local: true, requiresAccountId: false, supportsFreeTier: true, defaultBaseUrl: "http://127.0.0.1:8080/v1", apiKind: "openai_compatible" },
  // Custom
  { id: "custom", name: "Custom Endpoint", label: "Custom Endpoint", keyUrl: "", group: "custom", keyPolicy: "optional", local: false, requiresAccountId: false, supportsFreeTier: true, defaultBaseUrl: "http://127.0.0.1:8000/v1", apiKind: "openai_compatible" }
];

const PROVIDER_BY_ID: ReadonlyMap<string, ModelKeyProvider> = new Map(defaultModelKeyProviders.map((entry) => [entry.id, entry]));

const NORMALIZED_PROVIDER_LOOKUP: ReadonlyMap<string, ModelKeyProvider> = new Map([
  ...defaultModelKeyProviders.map((entry) => [entry.id.replace(/[^a-z0-9]/gu, ""), entry] as const),
  ...defaultModelKeyProviders.map((entry) => [entry.label.toLowerCase().replace(/[^a-z0-9]/gu, ""), entry] as const),
  ...defaultModelKeyProviders.map((entry) => [entry.name.toLowerCase().replace(/[^a-z0-9]/gu, ""), entry] as const),
  ["googleaistudio", PROVIDER_BY_ID.get("google")!],
  ["googleaistudiogemini", PROVIDER_BY_ID.get("google")!],
  ["googlegemini", PROVIDER_BY_ID.get("google")!],
  ["gemini", PROVIDER_BY_ID.get("google")!],
  ["llamacppserverlocal", PROVIDER_BY_ID.get("llamacpp")!]
]);

/** Looks up a provider by canonical id or human display label (case/punctuation-insensitive). */
export function findModelKeyProvider(value: unknown): ModelKeyProvider | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim().toLowerCase();
  if (!trimmed) return undefined;
  const exact = PROVIDER_BY_ID.get(trimmed);
  if (exact) return exact;
  return NORMALIZED_PROVIDER_LOOKUP.get(trimmed.replace(/[^a-z0-9]/gu, ""));
}

/** The natural default billing class for a provider when the user has not overridden it. */
export function defaultBillingClassForProvider(provider: ModelKeyProvider): ModelKeyBillingClass {
  if (provider.local || provider.group === "local") return "local";
  if (provider.supportsFreeTier || provider.group === "free_tier") return "free";
  return "paid";
}
