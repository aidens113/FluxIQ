// Browser-pure model provider identifiers, API kinds, key policies, billing classes, and normalization helpers.

/** All 26 MeritRouter built-in providers plus `custom` (27 total). */
export const MODEL_PROVIDER_IDS = [
  "anthropic",
  "openai",
  "google",
  "deepseek",
  "openrouter",
  "xai",
  "mistral",
  "groq",
  "together",
  "fireworks",
  "cerebras",
  "sambanova",
  "cohere",
  "perplexity",
  "deepinfra",
  "nebius",
  "novita",
  "hyperbolic",
  "nvidia",
  "cloudflare",
  "huggingface",
  "github",
  "ollama",
  "ollama_cloud",
  "lmstudio",
  "llamacpp",
  "custom"
] as const;

export type ModelProviderId = (typeof MODEL_PROVIDER_IDS)[number];

export const MODEL_API_KINDS = ["openai_compatible", "anthropic", "google_gemini"] as const;
export type ModelApiKind = (typeof MODEL_API_KINDS)[number];

export const MODEL_KEY_POLICIES = ["required", "optional", "none"] as const;
export type ModelKeyPolicy = (typeof MODEL_KEY_POLICIES)[number];

export const MODEL_BILLING_CLASSES = ["free", "paid", "local"] as const;
export type ModelBillingClass = (typeof MODEL_BILLING_CLASSES)[number];

export const MODEL_PROVIDER_GROUPS = ["cloud", "free_tier", "local", "custom"] as const;
export type ModelProviderGroup = (typeof MODEL_PROVIDER_GROUPS)[number];

export const MODEL_AUTH_STYLES = ["bearer", "x-api-key", "x-goog-api-key", "none"] as const;
export type ModelAuthStyle = (typeof MODEL_AUTH_STYLES)[number];

export const MODEL_TOKEN_LIMIT_PARAMS = ["max_tokens", "max_completion_tokens"] as const;
export type ModelTokenLimitParam = (typeof MODEL_TOKEN_LIMIT_PARAMS)[number];

export const MODEL_PROMPT_CACHE_STYLES = ["cache_control", "prompt_cache_key", "none"] as const;
export type ModelPromptCacheStyle = (typeof MODEL_PROMPT_CACHE_STYLES)[number];

export const MODEL_QUOTA_SCOPES = ["key", "project", "account"] as const;
export type ModelQuotaScope = (typeof MODEL_QUOTA_SCOPES)[number];

export const MODEL_LIST_SHAPES = [
  "openai",
  "openrouter",
  "google_native",
  "cohere",
  "cloudflare_search",
  "anthropic",
  "ollama_tags",
  "lmstudio_native",
  "deepinfra_list"
] as const;
export type ModelListShape = (typeof MODEL_LIST_SHAPES)[number];

export const MODEL_KEY_INFO_SHAPES = ["openrouter_key", "ollama_balance", "deepseek_balance"] as const;
export type ModelKeyInfoShape = (typeof MODEL_KEY_INFO_SHAPES)[number];

const MODEL_PROVIDER_ID_SET: ReadonlySet<string> = new Set(MODEL_PROVIDER_IDS);

/** Display-name/collapsed token lookup matching stored provider labels without keeping legacy alias layers. */
const NORMALIZED_PROVIDER_LOOKUP: ReadonlyMap<string, ModelProviderId> = new Map([
  ...MODEL_PROVIDER_IDS.map((id) => [id.replace(/[^a-z0-9]/g, ""), id] as const),
  ["anthropicclaude", "anthropic"],
  ["googleaistudio", "google"],
  ["googleaistudiogemini", "google"],
  ["googlegemini", "google"],
  ["gemini", "google"],
  ["ollamalocal", "ollama"],
  ["lmstudiolocal", "lmstudio"],
  ["llamacppserver", "llamacpp"],
  ["llamacppserverlocal", "llamacpp"],
  ["cloudflareworkersai", "cloudflare"],
  ["huggingfaceinferenceproviders", "huggingface"],
  ["githubmodels", "github"],
  ["mistralai", "mistral"],
  ["togetherai", "together"],
  ["fireworksai", "fireworks"],
  ["sambanovacloud", "sambanova"],
  ["nebiustokenfactory", "nebius"],
  ["novitaai", "novita"],
  ["customendpoint", "custom"]
]);

export function isModelProviderId(value: unknown): value is ModelProviderId {
  return typeof value === "string" && MODEL_PROVIDER_ID_SET.has(value);
}

/**
 * Resolves a canonical `ModelProviderId` from an exact id or human display label
 * (e.g. `"Anthropic (Claude)"` -> `"anthropic"`, `"Ollama Cloud"` -> `"ollama_cloud"`).
 */
export function normalizeModelProviderId(value: unknown): ModelProviderId | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim().toLowerCase();
  if (!trimmed) return undefined;
  if (MODEL_PROVIDER_ID_SET.has(trimmed)) return trimmed as ModelProviderId;
  const collapsed = trimmed.replace(/[^a-z0-9]/g, "");
  return NORMALIZED_PROVIDER_LOOKUP.get(collapsed);
}
