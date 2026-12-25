// Browser-pure authoritative metadata for all 26 MeritRouter built-in providers plus `custom` (27 total).
// Re-exported via `fluxiq/automation/llm-models` so browser surfaces never import `@fluxiq/contracts`.

import {
  MODEL_PROVIDER_IDS,
  isModelProviderId,
  type ModelApiKind,
  type ModelAuthStyle,
  type ModelKeyInfoShape,
  type ModelKeyPolicy,
  type ModelListShape,
  type ModelPromptCacheStyle,
  type ModelProviderGroup,
  type ModelProviderId,
  type ModelQuotaScope,
  type ModelRouterEndpoint,
  type ModelTokenLimitParam
} from "@fluxiq/contracts/platform";

export type SuggestedProviderModel = {
  readonly model: string;
  readonly displayName: string;
  readonly freeTier: boolean;
  readonly freeOnlyByKey?: boolean;
  readonly inputUsdPerMillion?: number;
  readonly outputUsdPerMillion?: number;
  readonly contextWindow?: number;
};

export type ProviderToolChoiceMap = {
  readonly auto: string | null;
  readonly none: string | null;
  readonly required: string | null;
};

export type ProviderCatalogEntry = {
  readonly id: ModelProviderId;
  readonly displayName: string;
  readonly group: ModelProviderGroup;
  readonly defaultBaseUrl: string;
  readonly chatPath: string;
  readonly apiKind: ModelApiKind;
  readonly auth: ModelAuthStyle;
  readonly keyPolicy: ModelKeyPolicy;
  readonly local: boolean;
  readonly requiresAccountId: boolean;
  readonly supportsFreeTier: boolean;
  readonly keyUrl: string | null;
  readonly baseUrlEnv: string | null;
  readonly extraHeaders: Readonly<Record<string, string>>;
  readonly modelListUrl: string | null;
  readonly modelListShape: ModelListShape;
  readonly modelListAuth: ModelAuthStyle | null;
  readonly modelListPaginated: boolean;
  readonly modelListFallbackUrl: string | null;
  readonly keyInfoUrl: string | null;
  readonly keyInfoShape: ModelKeyInfoShape | null;
  readonly tokenLimitParam: ModelTokenLimitParam;
  readonly unsupportedParams: readonly string[];
  readonly renameParams: Readonly<Record<string, string>>;
  readonly stripMessageName: boolean;
  readonly systemRoleMode: "system" | "developer" | "user_prefix";
  readonly supportsReasoningTokens: boolean;
  readonly toolChoice: ProviderToolChoiceMap;
  readonly structuredOutputWithTools: boolean;
  readonly imagesBase64Only: boolean;
  readonly temperatureMax: number | null;
  readonly bodyExtras: Readonly<Record<string, unknown>>;
  readonly promptCache: ModelPromptCacheStyle;
  readonly quotaScope: ModelQuotaScope;
  readonly freeModelIds: readonly string[] | null;
  readonly suggestedModels: readonly SuggestedProviderModel[];
};

const PASS_THROUGH: ProviderToolChoiceMap = Object.freeze({ auto: "auto", none: "none", required: "required" });
const OMIT_TOOL_CHOICE: ProviderToolChoiceMap = Object.freeze({ auto: null, none: null, required: null });
const AUTO_ONLY: ProviderToolChoiceMap = Object.freeze({ auto: "auto", none: null, required: null });
const OLLAMA_UNSUPPORTED: readonly string[] = Object.freeze(["logit_bias", "user", "logprobs", "top_logprobs"]);

function model(
  id: string,
  displayName: string,
  freeTier: boolean,
  opts?: { freeOnlyByKey?: boolean; inputUsdPerMillion?: number; outputUsdPerMillion?: number; contextWindow?: number }
): SuggestedProviderModel {
  return Object.freeze({
    model: id,
    displayName,
    freeTier,
    ...(opts?.freeOnlyByKey ? { freeOnlyByKey: true } : {}),
    ...(opts?.inputUsdPerMillion !== undefined ? { inputUsdPerMillion: opts.inputUsdPerMillion } : {}),
    ...(opts?.outputUsdPerMillion !== undefined ? { outputUsdPerMillion: opts.outputUsdPerMillion } : {}),
    ...(opts?.contextWindow !== undefined ? { contextWindow: opts.contextWindow } : {})
  });
}

function provider(
  spec: Pick<ProviderCatalogEntry, "id" | "displayName" | "group" | "defaultBaseUrl"> &
    Partial<Omit<ProviderCatalogEntry, "id" | "displayName" | "group" | "defaultBaseUrl">>
): ProviderCatalogEntry {
  const apiKind: ModelApiKind = spec.apiKind ?? "openai_compatible";
  const local = spec.local ?? spec.group === "local";
  return Object.freeze({
    id: spec.id,
    displayName: spec.displayName,
    group: spec.group,
    defaultBaseUrl: spec.defaultBaseUrl,
    chatPath: spec.chatPath ?? (apiKind === "anthropic" ? "/messages" : "/chat/completions"),
    apiKind,
    auth: spec.auth ?? (local ? "none" : apiKind === "anthropic" ? "x-api-key" : "bearer"),
    keyPolicy: spec.keyPolicy ?? (local ? "optional" : "required"),
    local,
    requiresAccountId: spec.requiresAccountId ?? false,
    supportsFreeTier: spec.supportsFreeTier ?? (spec.group === "free_tier" || local),
    keyUrl: spec.keyUrl ?? null,
    baseUrlEnv: spec.baseUrlEnv ?? null,
    extraHeaders: Object.freeze({ ...(spec.extraHeaders ?? {}) }),
    modelListUrl: spec.modelListUrl === undefined ? "{base}/models" : spec.modelListUrl,
    modelListShape: spec.modelListShape ?? (apiKind === "anthropic" ? "anthropic" : "openai"),
    modelListAuth: spec.modelListAuth ?? null,
    modelListPaginated: spec.modelListPaginated ?? false,
    modelListFallbackUrl: spec.modelListFallbackUrl ?? null,
    keyInfoUrl: spec.keyInfoUrl ?? null,
    keyInfoShape: spec.keyInfoShape ?? null,
    tokenLimitParam: spec.tokenLimitParam ?? "max_tokens",
    unsupportedParams: Object.freeze([...(spec.unsupportedParams ?? [])]),
    renameParams: Object.freeze({ ...(spec.renameParams ?? {}) }),
    stripMessageName: spec.stripMessageName ?? false,
    systemRoleMode: spec.systemRoleMode ?? "system",
    supportsReasoningTokens: spec.supportsReasoningTokens ?? false,
    toolChoice: spec.toolChoice ?? PASS_THROUGH,
    structuredOutputWithTools: spec.structuredOutputWithTools ?? true,
    imagesBase64Only: spec.imagesBase64Only ?? false,
    temperatureMax: spec.temperatureMax ?? null,
    bodyExtras: Object.freeze({ ...(spec.bodyExtras ?? {}) }),
    promptCache: spec.promptCache ?? "none",
    quotaScope: spec.quotaScope ?? "key",
    freeModelIds: spec.freeModelIds ? Object.freeze([...spec.freeModelIds]) : null,
    suggestedModels: Object.freeze([...(spec.suggestedModels ?? [])])
  });
}

export const PROVIDER_CATALOG: Readonly<Record<ModelProviderId, ProviderCatalogEntry>> = Object.freeze({
  anthropic: provider({
    id: "anthropic",
    displayName: "Anthropic (Claude)",
    group: "cloud",
    defaultBaseUrl: "https://api.anthropic.com/v1",
    apiKind: "anthropic",
    keyUrl: "https://console.anthropic.com/settings/keys",
    extraHeaders: { "anthropic-version": "2026-10-21" },
    toolChoice: { auto: "auto", none: "none", required: "any" },
    promptCache: "cache_control",
    supportsReasoningTokens: true,
    suggestedModels: [
      model("claude-haiku-5-5", "Claude Haiku 5.5", false, { inputUsdPerMillion: 0.1, outputUsdPerMillion: 0.5, contextWindow: 1_000_000 }),
      model("claude-sonnet-5-5", "Claude Sonnet 5.5", false, { inputUsdPerMillion: 2, outputUsdPerMillion: 10, contextWindow: 1_000_000 }),
      model("claude-opus-5-5", "Claude Opus 5.5", false, { inputUsdPerMillion: 4, outputUsdPerMillion: 20, contextWindow: 1_000_000 })
    ]
  }),
  openai: provider({
    id: "openai",
    displayName: "OpenAI",
    group: "cloud",
    defaultBaseUrl: "https://api.openai.com/v1",
    keyUrl: "https://platform.openai.com/api-keys",
    tokenLimitParam: "max_completion_tokens",
    promptCache: "prompt_cache_key",
    supportsReasoningTokens: true,
    suggestedModels: [
      model("gpt-4o-mini", "GPT-4o mini", false, { inputUsdPerMillion: 0.15, outputUsdPerMillion: 0.6, contextWindow: 128_000 }),
      model("gpt-4.1-mini", "GPT-4.1 mini", false, { inputUsdPerMillion: 0.4, outputUsdPerMillion: 1.6, contextWindow: 1_000_000 }),
      model("gpt-4o", "GPT-4o", false, { inputUsdPerMillion: 2.5, outputUsdPerMillion: 10, contextWindow: 128_000 })
    ]
  }),
  google: provider({
    id: "google",
    displayName: "Google AI Studio (Gemini)",
    group: "free_tier",
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    keyUrl: "https://aistudio.google.com/apikey",
    modelListUrl: "https://generativelanguage.googleapis.com/v1beta/models",
    modelListShape: "google_native",
    modelListAuth: "x-goog-api-key",
    modelListPaginated: true,
    modelListFallbackUrl: "{base}/models",
    toolChoice: AUTO_ONLY,
    quotaScope: "project",
    supportsReasoningTokens: true,
    suggestedModels: [
      model("gemini-flash-latest", "Gemini Flash (Latest)", true, { freeOnlyByKey: true, contextWindow: 1_000_000 }),
      model("gemini-pro-latest", "Gemini Pro (Latest)", false, { contextWindow: 1_000_000 }),
      model("gemini-2.5-flash", "Gemini 2.5 Flash", true, { freeOnlyByKey: true, inputUsdPerMillion: 0.3, outputUsdPerMillion: 2.5, contextWindow: 1_000_000 }),
      model("gemini-2.5-pro", "Gemini 2.5 Pro", false, { inputUsdPerMillion: 1.25, outputUsdPerMillion: 10, contextWindow: 1_000_000 }),
      model("gemini-2.5-flash-lite", "Gemini 2.5 Flash-Lite", true, { freeOnlyByKey: true, inputUsdPerMillion: 0.1, outputUsdPerMillion: 0.4, contextWindow: 1_000_000 })
    ]
  }),
  deepseek: provider({
    id: "deepseek",
    displayName: "DeepSeek",
    group: "cloud",
    defaultBaseUrl: "https://api.deepseek.com",
    keyUrl: "https://platform.deepseek.com/api_keys",
    keyInfoUrl: "{base}/user/balance",
    keyInfoShape: "deepseek_balance",
    unsupportedParams: ["frequency_penalty", "presence_penalty"],
    quotaScope: "account",
    supportsReasoningTokens: true,
    suggestedModels: [
      model("deepseek-flash", "DeepSeek V4.1 Flash", false, { inputUsdPerMillion: 0.3, outputUsdPerMillion: 1.2, contextWindow: 1_000_000 }),
      model("deepseek-v4-pro", "DeepSeek V4 Pro", false, { inputUsdPerMillion: 1.32, outputUsdPerMillion: 3.96, contextWindow: 1_000_000 })
    ]
  }),
  openrouter: provider({
    id: "openrouter",
    displayName: "OpenRouter",
    group: "free_tier",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    keyUrl: "https://openrouter.ai/keys",
    modelListShape: "openrouter",
    keyInfoUrl: "{base}/key",
    keyInfoShape: "openrouter_key",
    bodyExtras: { usage: { include: true }, provider: { allow_fallbacks: false } },
    promptCache: "prompt_cache_key",
    supportsReasoningTokens: true,
    suggestedModels: [
      model("meta-llama/llama-3.3-70b-instruct:free", "Llama 3.3 70B (Free)", true, { contextWindow: 131_072 }),
      model("qwen/qwen-2.5-72b-instruct:free", "Qwen 2.5 72B (Free)", true, { contextWindow: 32_768 }),
      model("google/gemma-3-27b-it:free", "Gemma 3 27B (Free)", true, { contextWindow: 131_072 })
    ]
  }),
  xai: provider({
    id: "xai",
    displayName: "xAI (Grok)",
    group: "cloud",
    defaultBaseUrl: "https://api.x.ai/v1",
    keyUrl: "https://console.x.ai/",
    supportsReasoningTokens: true,
    suggestedModels: [
      model("grok-3-mini", "Grok 3 Mini", false, { inputUsdPerMillion: 0.3, outputUsdPerMillion: 0.5, contextWindow: 131_072 }),
      model("grok-3", "Grok 3", false, { inputUsdPerMillion: 3, outputUsdPerMillion: 15, contextWindow: 131_072 })
    ]
  }),
  mistral: provider({
    id: "mistral",
    displayName: "Mistral AI",
    group: "free_tier",
    defaultBaseUrl: "https://api.mistral.ai/v1",
    keyUrl: "https://console.mistral.ai/api-keys",
    renameParams: { seed: "random_seed" },
    toolChoice: { auto: "auto", none: "none", required: "any" },
    suggestedModels: [
      model("mistral-small-latest", "Mistral Small", true, { freeOnlyByKey: true, inputUsdPerMillion: 0.1, outputUsdPerMillion: 0.3, contextWindow: 128_000 }),
      model("codestral-latest", "Codestral", true, { freeOnlyByKey: true, inputUsdPerMillion: 0.3, outputUsdPerMillion: 0.9, contextWindow: 256_000 })
    ]
  }),
  groq: provider({
    id: "groq",
    displayName: "Groq",
    group: "free_tier",
    defaultBaseUrl: "https://api.groq.com/openai/v1",
    keyUrl: "https://console.groq.com/keys",
    tokenLimitParam: "max_completion_tokens",
    unsupportedParams: ["logprobs", "logit_bias", "top_logprobs"],
    stripMessageName: true,
    structuredOutputWithTools: false,
    suggestedModels: [
      model("llama-3.3-70b-versatile", "Llama 3.3 70B Versatile", true, { freeOnlyByKey: true, inputUsdPerMillion: 0.59, outputUsdPerMillion: 0.79, contextWindow: 131_072 }),
      model("llama-3.1-8b-instant", "Llama 3.1 8B Instant", true, { freeOnlyByKey: true, inputUsdPerMillion: 0.05, outputUsdPerMillion: 0.08, contextWindow: 131_072 })
    ]
  }),
  together: provider({
    id: "together",
    displayName: "Together AI",
    group: "cloud",
    defaultBaseUrl: "https://api.together.ai/v1",
    keyUrl: "https://api.together.ai/settings/api-keys",
    supportsFreeTier: true,
    suggestedModels: [
      model("meta-llama/Llama-3.3-70B-Instruct-Turbo-Free", "Llama 3.3 70B Turbo (Free)", true, { contextWindow: 131_072 }),
      model("meta-llama/Llama-3.3-70B-Instruct-Turbo", "Llama 3.3 70B Turbo", false, { inputUsdPerMillion: 0.88, outputUsdPerMillion: 0.88, contextWindow: 131_072 })
    ]
  }),
  fireworks: provider({
    id: "fireworks",
    displayName: "Fireworks AI",
    group: "cloud",
    defaultBaseUrl: "https://api.fireworks.ai/inference/v1",
    keyUrl: "https://fireworks.ai/account/api-keys",
    toolChoice: AUTO_ONLY,
    bodyExtras: { context_length_exceeded_behavior: "error" },
    quotaScope: "account",
    suggestedModels: [
      model("accounts/fireworks/models/llama-v3p3-70b-instruct", "Llama 3.3 70B Instruct", false, { inputUsdPerMillion: 0.9, outputUsdPerMillion: 0.9, contextWindow: 131_072 })
    ]
  }),
  cerebras: provider({
    id: "cerebras",
    displayName: "Cerebras",
    group: "free_tier",
    defaultBaseUrl: "https://api.cerebras.ai/v1",
    keyUrl: "https://cloud.cerebras.ai/",
    tokenLimitParam: "max_completion_tokens",
    structuredOutputWithTools: false,
    imagesBase64Only: true,
    suggestedModels: [
      model("llama-3.3-70b", "Llama 3.3 70B", true, { freeOnlyByKey: true, inputUsdPerMillion: 0.85, outputUsdPerMillion: 1.2, contextWindow: 128_000 }),
      model("qwen-3-32b", "Qwen 3 32B", true, { freeOnlyByKey: true, contextWindow: 128_000 })
    ]
  }),
  sambanova: provider({
    id: "sambanova",
    displayName: "SambaNova Cloud",
    group: "free_tier",
    defaultBaseUrl: "https://api.sambanova.ai/v1",
    keyUrl: "https://cloud.sambanova.ai/apis",
    unsupportedParams: ["logit_bias"],
    suggestedModels: [
      model("Meta-Llama-3.3-70B-Instruct", "Llama 3.3 70B Instruct", true, { freeOnlyByKey: true, contextWindow: 131_072 }),
      model("DeepSeek-R1-Distill-Llama-70B", "DeepSeek R1 Distill 70B", true, { freeOnlyByKey: true, contextWindow: 32_768 })
    ]
  }),
  cohere: provider({
    id: "cohere",
    displayName: "Cohere",
    group: "free_tier",
    defaultBaseUrl: "https://api.cohere.ai/compatibility/v1",
    keyUrl: "https://dashboard.cohere.com/api-keys",
    modelListUrl: "https://api.cohere.com/v1/models?endpoint=chat",
    modelListShape: "cohere",
    modelListFallbackUrl: "{base}/models",
    unsupportedParams: ["logit_bias", "n", "parallel_tool_calls"],
    toolChoice: OMIT_TOOL_CHOICE,
    suggestedModels: [
      model("command-a-03-2025", "Command A", true, { freeOnlyByKey: true, inputUsdPerMillion: 2.5, outputUsdPerMillion: 10, contextWindow: 256_000 })
    ]
  }),
  perplexity: provider({
    id: "perplexity",
    displayName: "Perplexity",
    group: "cloud",
    defaultBaseUrl: "https://api.perplexity.ai",
    keyUrl: "https://www.perplexity.ai/settings/api",
    suggestedModels: [
      model("sonar", "Sonar", false, { inputUsdPerMillion: 1, outputUsdPerMillion: 1, contextWindow: 127_072 }),
      model("sonar-pro", "Sonar Pro", false, { inputUsdPerMillion: 3, outputUsdPerMillion: 15, contextWindow: 200_000 })
    ]
  }),
  deepinfra: provider({
    id: "deepinfra",
    displayName: "DeepInfra",
    group: "cloud",
    defaultBaseUrl: "https://api.deepinfra.com/v1/openai",
    keyUrl: "https://deepinfra.com/dash/api_keys",
    modelListUrl: "https://api.deepinfra.com/models/list",
    modelListShape: "deepinfra_list",
    modelListAuth: "none",
    modelListFallbackUrl: "{base}/models",
    quotaScope: "account",
    suggestedModels: [
      model("meta-llama/Llama-3.3-70B-Instruct", "Llama 3.3 70B Instruct", false, { inputUsdPerMillion: 0.23, outputUsdPerMillion: 0.4, contextWindow: 131_072 })
    ]
  }),
  nebius: provider({
    id: "nebius",
    displayName: "Nebius Token Factory",
    group: "cloud",
    defaultBaseUrl: "https://api.tokenfactory.nebius.com/v1",
    keyUrl: "https://studio.nebius.com/settings/api-keys",
    modelListUrl: "{base}/models?verbose=true",
    toolChoice: AUTO_ONLY,
    suggestedModels: [
      model("meta-llama/Llama-3.3-70B-Instruct", "Llama 3.3 70B Instruct", false, { inputUsdPerMillion: 0.13, outputUsdPerMillion: 0.4, contextWindow: 131_072 })
    ]
  }),
  novita: provider({
    id: "novita",
    displayName: "Novita AI",
    group: "cloud",
    defaultBaseUrl: "https://api.novita.ai/v3/openai",
    keyUrl: "https://novita.ai/settings/key-management",
    suggestedModels: [
      model("meta-llama/llama-3.3-70b-instruct", "Llama 3.3 70B Instruct", false, { inputUsdPerMillion: 0.39, outputUsdPerMillion: 0.39, contextWindow: 131_072 })
    ]
  }),
  hyperbolic: provider({
    id: "hyperbolic",
    displayName: "Hyperbolic",
    group: "cloud",
    defaultBaseUrl: "https://api.hyperbolic.xyz/v1",
    keyUrl: "https://app.hyperbolic.xyz/settings",
    suggestedModels: [
      model("meta-llama/Llama-3.3-70B-Instruct", "Llama 3.3 70B Instruct", false, { inputUsdPerMillion: 0.4, outputUsdPerMillion: 0.4, contextWindow: 131_072 })
    ]
  }),
  nvidia: provider({
    id: "nvidia",
    displayName: "NVIDIA",
    group: "free_tier",
    defaultBaseUrl: "https://integrate.api.nvidia.com/v1",
    keyUrl: "https://build.nvidia.com/settings/api-keys",
    temperatureMax: 1,
    suggestedModels: [
      model("meta/llama-3.3-70b-instruct", "Llama 3.3 70B Instruct", true, { freeOnlyByKey: true, contextWindow: 131_072 }),
      model("nvidia/llama-3.1-nemotron-70b-instruct", "Nemotron 70B Instruct", true, { freeOnlyByKey: true, contextWindow: 131_072 })
    ]
  }),
  cloudflare: provider({
    id: "cloudflare",
    displayName: "Cloudflare Workers AI",
    group: "free_tier",
    defaultBaseUrl: "https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1",
    keyUrl: "https://dash.cloudflare.com/profile/api-tokens",
    requiresAccountId: true,
    modelListUrl: "https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/models/search",
    modelListShape: "cloudflare_search",
    modelListFallbackUrl: "{base}/models",
    toolChoice: OMIT_TOOL_CHOICE,
    quotaScope: "account",
    suggestedModels: [
      model("@cf/meta/llama-3.3-70b-instruct-fp8-fast", "Llama 3.3 70B FP8 Fast", true, { freeOnlyByKey: true, contextWindow: 24_000 })
    ]
  }),
  huggingface: provider({
    id: "huggingface",
    displayName: "Hugging Face Inference Providers",
    group: "free_tier",
    defaultBaseUrl: "https://router.huggingface.co/v1",
    keyUrl: "https://huggingface.co/settings/tokens",
    suggestedModels: [
      model("Qwen/Qwen2.5-72B-Instruct", "Qwen 2.5 72B Instruct", true, { freeOnlyByKey: true, contextWindow: 32_768 })
    ]
  }),
  github: provider({
    id: "github",
    displayName: "GitHub Models",
    group: "free_tier",
    defaultBaseUrl: "https://models.inference.ai.azure.com",
    keyUrl: "https://github.com/settings/tokens",
    suggestedModels: [
      model("gpt-4o-mini", "GPT-4o mini (GitHub)", true, { freeOnlyByKey: true, contextWindow: 128_000 }),
      model("Meta-Llama-3.1-70B-Instruct", "Llama 3.1 70B Instruct", true, { freeOnlyByKey: true, contextWindow: 131_072 })
    ]
  }),
  ollama: provider({
    id: "ollama",
    displayName: "Ollama (local)",
    group: "local",
    defaultBaseUrl: "http://127.0.0.1:11434/v1",
    auth: "none",
    keyPolicy: "none",
    local: true,
    baseUrlEnv: "OLLAMA_HOST",
    modelListUrl: "{root}/api/tags",
    modelListShape: "ollama_tags",
    modelListFallbackUrl: "{base}/models",
    unsupportedParams: OLLAMA_UNSUPPORTED,
    toolChoice: OMIT_TOOL_CHOICE,
    structuredOutputWithTools: false,
    suggestedModels: [
      model("llama3.1:8b", "Llama 3.1 8B", true, { contextWindow: 32_768 }),
      model("qwen2.5:14b", "Qwen 2.5 14B", true, { contextWindow: 32_768 })
    ]
  }),
  ollama_cloud: provider({
    id: "ollama_cloud",
    displayName: "Ollama Cloud",
    group: "free_tier",
    defaultBaseUrl: "https://ollama.com/v1",
    keyUrl: "https://ollama.com/settings/keys",
    modelListUrl: "{root}/api/tags",
    modelListShape: "ollama_tags",
    modelListFallbackUrl: "{base}/models",
    keyInfoUrl: "{root}/api/balance",
    keyInfoShape: "ollama_balance",
    unsupportedParams: OLLAMA_UNSUPPORTED,
    toolChoice: OMIT_TOOL_CHOICE,
    structuredOutputWithTools: false,
    quotaScope: "account",
    suggestedModels: [
      model("deepseek-v3.1:671b", "DeepSeek V3.1 671B", true, { freeOnlyByKey: true }),
      model("qwen3:32b", "Qwen 3 32B", true, { freeOnlyByKey: true })
    ]
  }),
  lmstudio: provider({
    id: "lmstudio",
    displayName: "LM Studio (local)",
    group: "local",
    defaultBaseUrl: "http://127.0.0.1:1234/v1",
    keyPolicy: "optional",
    local: true,
    modelListUrl: "{root}/api/v1/models",
    modelListShape: "lmstudio_native",
    modelListFallbackUrl: "{base}/models",
    toolChoice: AUTO_ONLY,
    structuredOutputWithTools: false,
    suggestedModels: [
      model("local-model", "Loaded Model", true)
    ]
  }),
  llamacpp: provider({
    id: "llamacpp",
    displayName: "llama.cpp server",
    group: "local",
    defaultBaseUrl: "http://127.0.0.1:8080/v1",
    keyPolicy: "optional",
    local: true,
    toolChoice: AUTO_ONLY,
    structuredOutputWithTools: false,
    suggestedModels: [
      model("default", "Loaded Model", true)
    ]
  }),
  custom: provider({
    id: "custom",
    displayName: "Custom Endpoint",
    group: "custom",
    defaultBaseUrl: "http://127.0.0.1:8000/v1",
    keyPolicy: "optional",
    supportsFreeTier: true
  })
});

export function getProviderCatalogEntry(id: ModelProviderId): ProviderCatalogEntry {
  return PROVIDER_CATALOG[id];
}

export function listProviderCatalogEntries(): ProviderCatalogEntry[] {
  return MODEL_PROVIDER_IDS.map((id) => PROVIDER_CATALOG[id]);
}

export function stripBaseRootUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/u, "").replace(/\/v1$/iu, "");
}

export function resolveProviderCatalogBaseUrl(
  entry: Pick<ProviderCatalogEntry, "id" | "defaultBaseUrl">,
  overrides?: { baseUrl?: string | null | undefined; accountId?: string | null | undefined }
): string {
  const trimmedBase = overrides?.baseUrl?.trim();
  const template = trimmedBase || entry.defaultBaseUrl;
  const trimmedAccount = overrides?.accountId?.trim();
  const resolved = template.replace(/\{account_id\}/gu, () => {
    if (!trimmedAccount) throw new Error(`Provider "${entry.id}" requires an accountId or custom baseUrl.`);
    return encodeURIComponent(trimmedAccount);
  });
  return resolved.replace(/\/+$/u, "");
}

export function resolveProviderCatalogUrl(
  template: string,
  entry: Pick<ProviderCatalogEntry, "id" | "defaultBaseUrl">,
  overrides?: { baseUrl?: string | null | undefined; accountId?: string | null | undefined }
): string {
  const base = resolveProviderCatalogBaseUrl(entry, overrides);
  const root = stripBaseRootUrl(base);
  const trimmedAccount = overrides?.accountId?.trim();
  return template
    .replace(/\{base\}/gu, () => base)
    .replace(/\{root\}/gu, () => root)
    .replace(/\{account_id\}/gu, () => {
      if (!trimmedAccount) throw new Error(`Provider "${entry.id}" requires an accountId or custom baseUrl.`);
      return encodeURIComponent(trimmedAccount);
    });
}

export function buildSuggestedRouterEndpoints(providers: Iterable<ModelProviderId>): ModelRouterEndpoint[] {
  const out: ModelRouterEndpoint[] = [];
  for (const id of providers) {
    const entry = PROVIDER_CATALOG[id];
    for (const item of entry.suggestedModels) {
      out.push({
        id: `${id}/${item.model}`,
        provider: id,
        model: item.model,
        displayName: item.displayName,
        freeTier: item.freeTier,
        ...(item.freeOnlyByKey ? { freeOnlyByKey: true } : {}),
        ...(item.inputUsdPerMillion !== undefined ? { inputUsdPerMillion: item.inputUsdPerMillion } : {}),
        ...(item.outputUsdPerMillion !== undefined ? { outputUsdPerMillion: item.outputUsdPerMillion } : {}),
        ...(item.contextWindow !== undefined ? { contextWindow: item.contextWindow } : {}),
        enabled: true
      });
    }
  }
  return out;
}

export function findSuggestedModel(providerId: ModelProviderId, modelId: string): SuggestedProviderModel | undefined {
  return PROVIDER_CATALOG[providerId].suggestedModels.find((item) => item.model === modelId);
}

/** Infers a provider id from `<provider>/<model>` prefix or unique catalog match; undefined when ambiguous or unknown. */
export function inferProviderFromModelId(modelId: unknown): ModelProviderId | undefined {
  if (typeof modelId !== "string" || !modelId.trim()) return undefined;
  const trimmed = modelId.trim();
  const slash = trimmed.indexOf("/");
  if (slash > 0) {
    const prefix = trimmed.slice(0, slash);
    if (isModelProviderId(prefix)) return prefix;
  }
  let matched: ModelProviderId | undefined;
  for (const id of MODEL_PROVIDER_IDS) {
    if (PROVIDER_CATALOG[id].suggestedModels.some((entry) => entry.model === trimmed)) {
      if (matched !== undefined) return undefined;
      matched = id;
    }
  }
  return matched;
}
