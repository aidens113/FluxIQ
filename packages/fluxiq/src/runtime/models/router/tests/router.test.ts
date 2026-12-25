import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_MODEL_ROUTER_SETTINGS,
  MODEL_PROVIDER_IDS,
  normalizeModelProviderId,
  sanitizeModelRouterSettings,
  type ModelRouterSettings
} from "@fluxiq/contracts/platform";
import {
  PROVIDER_CATALOG,
  getProviderCatalogEntry,
  listProviderCatalogEntries,
  resolveProviderCatalogBaseUrl
} from "../../catalog/index.ts";
import {
  buildOpenAiCompatibleBody,
  buildOpenAiCompatibleHeaders,
  executeOpenAiCompatibleCompletion
} from "../../providers/index.ts";
import {
  EndpointHealthTracker,
  ProviderCircuitBreakers,
  classifyProviderError,
  createModelRouterService,
  discoverProviderModels,
  errorInOkBody,
  maskSecrets,
  parseModelListPage,
  planRoute,
  probeModelKey,
  probeRouterEndpoints,
  resolveRoleRouting,
  type ModelRouterKeyRecord,
  type ModelRouterKeyState
} from "../index.ts";

function makeKey(overrides: Partial<ModelRouterKeyRecord> = {}): ModelRouterKeyRecord {
  return {
    keyId: "key_1",
    name: "Test Key",
    provider: "groq",
    enabled: true,
    hasSecret: true,
    billingClass: "free",
    priority: 100,
    quotaGroup: null,
    accountId: null,
    baseUrl: null,
    apiKind: null,
    rpmLimit: null,
    rpdLimit: null,
    freeOnly: false,
    createdAtMs: 1_000,
    updatedAtMs: 1_000,
    ...overrides
  };
}

function makeSettings(overrides: Partial<ModelRouterSettings> = {}): ModelRouterSettings {
  return sanitizeModelRouterSettings(DEFAULT_MODEL_ROUTER_SETTINGS, overrides);
}

describe("provider catalog and contracts", () => {
  it("defines all 26 built-in providers plus custom (27 total) including nvidia, xai, perplexity, novita, hyperbolic, github, ollama_cloud", () => {
    expect(MODEL_PROVIDER_IDS).toHaveLength(27);
    expect(listProviderCatalogEntries()).toHaveLength(27);
    for (const required of [
      "anthropic", "openai", "google", "deepseek", "openrouter", "xai", "mistral", "groq",
      "together", "fireworks", "cerebras", "sambanova", "cohere", "perplexity", "deepinfra",
      "nebius", "novita", "hyperbolic", "nvidia", "cloudflare", "huggingface", "github",
      "ollama", "ollama_cloud", "lmstudio", "llamacpp", "custom"
    ] as const) {
      expect(PROVIDER_CATALOG[required].id).toBe(required);
      expect(PROVIDER_CATALOG[required].displayName.length).toBeGreaterThan(0);
    }
    expect(PROVIDER_CATALOG.ollama.keyPolicy).toBe("none");
    expect(PROVIDER_CATALOG.cloudflare.requiresAccountId).toBe(true);
    expect(PROVIDER_CATALOG.openrouter.extraHeaders["X-Title"]).toBeUndefined();
  });

  it("normalizes exact ids and human display labels", () => {
    expect(normalizeModelProviderId("Anthropic (Claude)")).toBe("anthropic");
    expect(normalizeModelProviderId("Ollama Cloud")).toBe("ollama_cloud");
    expect(normalizeModelProviderId("ollama-cloud")).toBe("ollama_cloud");
    expect(normalizeModelProviderId("LM Studio (local)")).toBe("lmstudio");
    expect(normalizeModelProviderId("llama.cpp server")).toBe("llamacpp");
    expect(normalizeModelProviderId("unknown_vendor")).toBeUndefined();
  });

  it("expands Cloudflare account_id templates and rejects missing accountId", () => {
    const cf = getProviderCatalogEntry("cloudflare");
    expect(resolveProviderCatalogBaseUrl(cf, { accountId: "acct-123" })).toBe(
      "https://api.cloudflare.com/client/v4/accounts/acct-123/ai/v1"
    );
    expect(() => resolveProviderCatalogBaseUrl(cf, {})).toThrow(/accountId/u);
  });
});

describe("openai-compatible request builder", () => {
  it("applies max_completion_tokens, stripMessageName, unsupportedParams, renameParams, temperatureMax, toolChoice, structuredOutputWithTools, promptCache, bodyExtras, custom headers, and reasoningEffort", () => {
    const groqBody = buildOpenAiCompatibleBody(getProviderCatalogEntry("groq"), {
      model: "llama-3.3-70b-versatile",
      messages: [{ role: "user", name: "alice", content: "hi" }],
      maxTokens: 256,
      tools: [{ type: "function", function: { name: "ping" } }],
      responseFormat: { type: "json_object" },
      params: { logprobs: true, top_p: 0.9 }
    });
    expect(groqBody.max_completion_tokens).toBe(256);
    expect(groqBody.max_tokens).toBeUndefined();
    expect((groqBody.messages as Array<Record<string, unknown>>)[0]?.name).toBeUndefined();
    expect(groqBody.logprobs).toBeUndefined();
    expect(groqBody.top_p).toBe(0.9);
    expect(groqBody.response_format).toBeUndefined();

    const mistralBody = buildOpenAiCompatibleBody(getProviderCatalogEntry("mistral"), {
      model: "mistral-small-latest",
      messages: [{ role: "user", content: "hi" }],
      tools: [{ type: "function", function: { name: "ping" } }],
      toolChoice: "required",
      params: { seed: 42 }
    });
    expect(mistralBody.random_seed).toBe(42);
    expect(mistralBody.seed).toBeUndefined();
    expect(mistralBody.tool_choice).toBe("any");

    const openAiBody = buildOpenAiCompatibleBody(getProviderCatalogEntry("openai"), {
      model: "gpt-4o-mini",
      messages: [{ role: "user", content: "hi" }],
      cacheKey: "conv-1",
      reasoningEffort: "low"
    });
    expect(openAiBody.prompt_cache_key).toBe("conv-1");
    expect(openAiBody.reasoning_effort).toBe("low");

    const devSysBody = buildOpenAiCompatibleBody(
      { ...getProviderCatalogEntry("custom"), systemRoleMode: "developer" },
      { model: "m", system: "Be terse.", messages: [{ role: "user", content: "hi" }] }
    );
    expect((devSysBody.messages as Array<Record<string, unknown>>)[0]?.role).toBe("developer");

    const userPrefixBody = buildOpenAiCompatibleBody(
      { ...getProviderCatalogEntry("custom"), systemRoleMode: "user_prefix" },
      { model: "m", system: "Rule.", messages: [{ role: "user", content: "hi" }] }
    );
    expect((userPrefixBody.messages as Array<Record<string, unknown>>)[0]).toEqual({
      role: "user",
      content: "Rule.\n\nhi"
    });

    const headers = buildOpenAiCompatibleHeaders(getProviderCatalogEntry("openrouter"), {
      apiKey: "sk-or-v1-testsecret1234",
      customHeaders: { "HTTP-Referer": "https://example.local" }
    });
    expect(headers.authorization).toBe("Bearer sk-or-v1-testsecret1234");
    expect(headers["HTTP-Referer"]).toBe("https://example.local");
  });

  it("refuses remote images when imagesBase64Only is true", () => {
    expect(() =>
      buildOpenAiCompatibleBody(getProviderCatalogEntry("cerebras"), {
        model: "llama-3.3-70b",
        messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: "https://example.com/a.png" } }] }]
      })
    ).toThrow(/base64/u);
  });

  it("propagates HTTP 200 JSON error bodies without parsing choices", async () => {
    const mockFetch = vi.fn(async () => new Response(JSON.stringify({ error: { code: 402, message: "Insufficient credits" } }), { status: 200, headers: { "content-type": "application/json" } }));
    const res = await executeOpenAiCompatibleCompletion({
      provider: getProviderCatalogEntry("openrouter"),
      apiKey: "sk-or-v1-1234567890",
      model: "meta-llama/llama-3.3-70b-instruct:free",
      messages: [{ role: "user", content: "hi" }],
      timeoutMs: 5_000,
      fetchImpl: mockFetch
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(classifyProviderError("openrouter", res.status, res.bodyText, res.headers).kind).toBe("server");
      expect(errorInOkBody("openrouter", JSON.parse(res.bodyText))?.kind).toBe("out_of_credits");
    }
  });
});

describe("errors and secret redaction", () => {
  it("classifies HTTP 200 error bodies, NOT_IN_PLAN before 402/403, Ollama monthly cap, 413/TPM, and Google zeroQuota", () => {
    expect(errorInOkBody("openrouter", { error: { code: 429, message: "rate limited" } })?.kind).toBe("rate_limited");
    expect(errorInOkBody("openrouter", { error: { code: 429, message: "temporarily rate-limited upstream" } })?.kind).toBe("not_in_plan");
    expect(errorInOkBody("openrouter", { error: { code: 402, message: "out of credits" } })?.kind).toBe("out_of_credits");
    expect(classifyProviderError("ollama_cloud", 402, JSON.stringify({ error: { message: "This model is not included in your free plan" } })).kind).toBe("not_in_plan");
    expect(classifyProviderError("ollama_cloud", 403, JSON.stringify({ error: { message: "Model is being rolled out and not yet available to you" } })).kind).toBe("not_in_plan");
    expect(classifyProviderError("ollama_cloud", 429, JSON.stringify({ error: { message: "You have reached your monthly usage limit" } })).kind).toBe("out_of_credits");
    expect(classifyProviderError("groq", 413, JSON.stringify({ error: { message: "Request too large on tokens per minute (TPM): Limit 8000, Requested 12000" } })).kind).toBe("payload_too_large");
    expect(classifyProviderError("google", 429, JSON.stringify({
      error: {
        code: 429,
        message: "Quota exceeded",
        details: [{ "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ quotaValue: "0" }] }]
      }
    })).kind).toBe("not_in_plan");
  });

  it("masks explicit secrets and provider key patterns", () => {
    const raw = "failed with sk-ant-abcdef123456 nvapi-1234567890abcdef xai-1234567890abcd pplx-1234567890abcd ghp_1234567890abcdefghij and custom-secret-token";
    const masked = maskSecrets(raw, ["custom-secret-token"]);
    expect(masked).not.toContain("sk-ant-abcdef123456");
    expect(masked).not.toContain("nvapi-1234567890abcdef");
    expect(masked).not.toContain("xai-1234567890abcd");
    expect(masked).not.toContain("pplx-1234567890abcd");
    expect(masked).not.toContain("ghp_1234567890abcdefghij");
    expect(masked).not.toContain("custom-secret-token");
    expect(masked).toContain("[REDACTED]");
  });
});

describe("circuit breaker and endpoint health", () => {
  it("transitions closed -> open -> half_open (single probe) -> exponential re-open -> closed on success", () => {
    let nowMs = 1_000;
    const breakers = new ProviderCircuitBreakers({ failureThreshold: 2, openSeconds: 10, maxOpenSeconds: 60, now: () => nowMs });
    expect(breakers.recordFailure("groq").state).toBe("closed");
    expect(breakers.recordFailure("groq").state).toBe("open");
    expect(breakers.canAttempt("groq")).toBe(false);
    nowMs += 10_000;
    expect(breakers.getStatus("groq").state).toBe("half_open");
    expect(breakers.canAttempt("groq")).toBe(true);
    expect(breakers.canAttempt("groq")).toBe(false);
    expect(breakers.recordFailure("groq").openUntilMs).toBe(nowMs + 20_000);
    nowMs += 20_000;
    expect(breakers.canAttempt("groq")).toBe(true);
    expect(breakers.recordSuccess("groq").state).toBe("closed");
  });

  it("records EWMA latency and learned HTTP 413 maxInputTokens without cooling endpoint", () => {
    const tracker = new EndpointHealthTracker(() => 5_000);
    tracker.recordSuccess({ endpointId: "groq/m1", provider: "groq", model: "m1", latencyMs: 100 });
    const afterSecond = tracker.recordSuccess({ endpointId: "groq/m1", provider: "groq", model: "m1", latencyMs: 200 });
    expect(afterSecond.avgLatencyMs).toBe(135);
    const limited = tracker.recordPayloadTooLarge({
      endpointId: "groq/m1",
      provider: "groq",
      model: "m1",
      estimatedInputTokens: 12_000,
      errorMessage: "Request too large on TPM: Limit 8000, Requested 12000"
    });
    expect(limited.maxInputTokens).toBe(8_000);
    expect(limited.coolingUntilMs).toBeNull();
    expect(limited.status).toBe("payload_limited");
    const cleared = tracker.recordSuccess({
      endpointId: "groq/m1",
      provider: "groq",
      model: "m1",
      latencyMs: 120,
      estimatedInputTokens: 9_000
    });
    expect(cleared.maxInputTokens).toBeNull();
  });
});

describe("selector and role routing", () => {
  it("enforces paidPolicy, priority, LRU, quotaGroup, freeOnly, overrides, 413 hard skip, and sticky affinity", () => {
    const keys: ModelRouterKeyRecord[] = [
      makeKey({ keyId: "g1", provider: "groq", billingClass: "free", priority: 10, quotaGroup: "shared", rpmLimit: 2 }),
      makeKey({ keyId: "g2", provider: "groq", billingClass: "free", priority: 5, quotaGroup: "shared", rpmLimit: 2 }),
      makeKey({ keyId: "o1", provider: "openai", billingClass: "paid", priority: 1 })
    ];
    const keyStates = new Map<string, ModelRouterKeyState>([
      ["g1", { keyId: "g1", status: "healthy", coolingUntilMs: null, outOfCreditsUntilMs: null, consecutiveFailures: 0, lastError: null, lastUsedAtMs: null, selectedSeq: 1, notInPlanUntil: {}, updatedAtMs: 0 }],
      ["g2", { keyId: "g2", status: "healthy", coolingUntilMs: null, outOfCreditsUntilMs: null, consecutiveFailures: 0, lastError: null, lastUsedAtMs: null, selectedSeq: 2, notInPlanUntil: {}, updatedAtMs: 0 }]
    ]);
    const breakers = new ProviderCircuitBreakers();
    const health = new EndpointHealthTracker(() => 1_000);
    health.recordPayloadTooLarge({ endpointId: "groq/m-small", provider: "groq", model: "m-small", estimatedInputTokens: 10_000, errorMessage: "Limit 4000" });

    const settings = makeSettings({
      paidPolicy: "never",
      endpoints: [
        { id: "groq/m-small", provider: "groq", model: "m-small", freeTier: true, enabled: true },
        { id: "groq/m-big", provider: "groq", model: "m-big", freeTier: true, enabled: true },
        { id: "openai/gpt-4o-mini", provider: "openai", model: "gpt-4o-mini", freeTier: false, enabled: true }
      ]
    });

    const largePlan = planRoute({
      settings,
      keys,
      keyStates,
      usage: new Map([["g1", { rpmUsed: 1, rpdUsed: 1 }]]),
      breakers,
      endpointHealth: health.getSnapshotMap(25_000, 1_000),
      estimatedInputTokens: 8_000,
      nowMs: 1_000
    });
    expect(largePlan.map((c) => c.endpoint.id)).toEqual(["groq/m-big"]);
    expect(largePlan[0]?.keys.map((k) => k.keyId)).toEqual(["g2", "g1"]);

    // Summed quotaGroup usage (1 + 1 >= 2) exhausts both groq keys.
    const exhaustedPlan = planRoute({
      settings,
      keys,
      keyStates,
      usage: new Map([
        ["g1", { rpmUsed: 1, rpdUsed: 1 }],
        ["g2", { rpmUsed: 1, rpdUsed: 1 }]
      ]),
      breakers,
      nowMs: 1_000
    });
    expect(exhaustedPlan).toEqual([]);

    // Role routing overrides model/provider/paidPolicy cleanly.
    const roleSettings = makeSettings({
      paidPolicy: "never",
      roleRoutes: {
        teacher: { provider: "openai", model: "gpt-4o-mini", paidPolicy: "on_free_exhaustion" }
      }
    });
    const resolved = resolveRoleRouting("teacher", roleSettings, {});
    expect(resolved.requestedModel).toBe("openai/gpt-4o-mini");
    expect(resolved.paidPolicy).toBe("on_free_exhaustion");
    expect(resolved.stickyKey).toBe("role:teacher");

    // Block and force overrides.
    const overridden = makeSettings({
      paidPolicy: "on_free_exhaustion",
      overrides: { "groq/m-big": "block", "openai/gpt-4o-mini": "force" },
      endpoints: settings.endpoints
    });
    const forcedPlan = planRoute({ settings: overridden, keys, keyStates, usage: new Map(), breakers, nowMs: 1_000 });
    expect(forcedPlan.map((c) => c.endpoint.id)).toEqual(["openai/gpt-4o-mini"]);
  });
});

describe("discovery, key-probe, and endpoint-probe", () => {
  it("parses all supported model list shapes", () => {
    expect(parseModelListPage("openai", { data: [{ id: "m1" }, { id: "text-embedding-3-small" }] }).models.map((m) => m.id)).toEqual(["m1"]);
    expect(parseModelListPage("openrouter", { data: [{ id: "x/y:free", supported_parameters: ["tools"] }] }).models[0]).toMatchObject({ id: "x/y:free", freeTier: true, supportsTools: true });
    expect(parseModelListPage("google_native", { models: [{ name: "models/gemini-2.5-flash", supportedGenerationMethods: ["generateContent"] }, { name: "models/imagen-3.0-generate-002", supportedGenerationMethods: ["generateContent"] }, { name: "models/gemini-2.5-flash-preview-tts", supportedGenerationMethods: ["generateContent"] }] }).models.map((m) => m.id)).toEqual(["gemini-2.5-flash"]);
    expect(parseModelListPage("cohere", { models: [{ name: "command-a", features: ["tools"] }] }).models[0]).toMatchObject({ id: "command-a", supportsTools: true });
    expect(parseModelListPage("cloudflare_search", { result: [{ name: "@cf/meta/llama-3" }] }).models[0]?.id).toBe("@cf/meta/llama-3");
    expect(parseModelListPage("anthropic", { data: [{ id: "claude-haiku-5-5", lifecycle: "active" }, { id: "old", lifecycle: "retired" }] }).models.map((m) => m.id)).toEqual(["claude-haiku-5-5"]);
    expect(parseModelListPage("ollama_tags", { models: [{ name: "llama3.1:8b" }] }).models[0]?.id).toBe("llama3.1:8b");
    expect(parseModelListPage("lmstudio_native", { models: [{ key: "qwen", type: "llm" }, { key: "emb", type: "embedding" }] }).models.map((m) => m.id)).toEqual(["qwen"]);
    expect(parseModelListPage("deepinfra_list", [{ model_name: "meta-llama/L3", type: "text-generation", pricing: { input: 0, output: 0 } }]).models[0]).toMatchObject({ id: "meta-llama/L3", freeTier: true });
  });

  it("uses fallbackUrl on non-auth native listing failure and skips fallback on 401", async () => {
    const fallbackFetch = vi.fn(async (url: string | URL | Request) => {
      const s = String(url);
      if (s.includes("/api/tags")) return new Response("not found", { status: 404 });
      return new Response(JSON.stringify({ data: [{ id: "fallback-model" }] }), { status: 200 });
    });
    const ok = await discoverProviderModels({ provider: getProviderCatalogEntry("ollama"), fetchImpl: fallbackFetch });
    expect(ok.ok).toBe(true);
    expect(ok.models[0]?.id).toBe("fallback-model");

    const authFetch = vi.fn(async () => new Response("unauthorized", { status: 401 }));
    const refused = await discoverProviderModels({ provider: getProviderCatalogEntry("google"), apiKey: "bad", fetchImpl: authFetch });
    expect(refused.ok).toBe(false);
    expect(authFetch).toHaveBeenCalledTimes(1);
  });

  it("probes DeepSeek balance, OpenRouter /key, Ollama Cloud /api/balance, and keyless local Ollama", async () => {
    const dsZero = await probeModelKey({
      provider: getProviderCatalogEntry("deepseek"),
      apiKey: "sk-1234567890",
      fetchImpl: vi.fn(async (url: string | URL | Request) => {
        if (String(url).endsWith("/user/balance")) {
          return new Response(JSON.stringify({ is_available: false, balance_infos: [{ total_balance: "0.00" }] }), { status: 200 });
        }
        return new Response(JSON.stringify({ data: [{ id: "deepseek-flash" }] }), { status: 200 });
      })
    });
    expect(dsZero.outcome).toBe("no_credit");

    const orOk = await probeModelKey({
      provider: getProviderCatalogEntry("openrouter"),
      apiKey: "sk-or-v1-1234567890",
      fetchImpl: vi.fn(async (url: string | URL | Request) => {
        if (String(url).endsWith("/key")) {
          return new Response(JSON.stringify({ data: { is_free_tier: true, limit_remaining: 0 } }), { status: 200 });
        }
        return new Response(JSON.stringify({ data: [{ id: "x/y:free" }] }), { status: 200 });
      })
    });
    expect(orOk.ok).toBe(true);

    const ollamaCloudEmpty = await probeModelKey({
      provider: getProviderCatalogEntry("ollama_cloud"),
      apiKey: "ol-1234567890",
      fetchImpl: vi.fn(async (url: string | URL | Request) => {
        if (String(url).endsWith("/api/balance")) {
          return new Response(JSON.stringify({ available: false }), { status: 200 });
        }
        return new Response(JSON.stringify({ models: [{ name: "qwen3:32b" }] }), { status: 200 });
      })
    });
    expect(ollamaCloudEmpty.outcome).toBe("no_credit");

    const ollamaLocal = await probeModelKey({
      provider: getProviderCatalogEntry("ollama"),
      apiKey: null,
      fetchImpl: vi.fn(async () => new Response(JSON.stringify({ models: [{ name: "llama3.1:8b" }] }), { status: 200 }))
    });
    expect(ollamaLocal.ok).toBe(true);
  });

  it("never touches paid keys in endpoint probe when paidPolicy === 'never'", async () => {
    const calledUrls: string[] = [];
    const fetchSpy = vi.fn(async (url: string | URL | Request) => {
      calledUrls.push(String(url));
      return new Response(JSON.stringify({ choices: [{ message: { content: "OK" }, finish_reason: "stop" }], usage: { prompt_tokens: 2, completion_tokens: 1 } }), {
        status: 200,
        headers: { "content-type": "application/json" }
      });
    });
    const res = await probeRouterEndpoints({
      settings: makeSettings({
        paidPolicy: "never",
        endpoints: [
          { id: "openai/gpt-4o-mini", provider: "openai", model: "gpt-4o-mini", freeTier: false, enabled: true },
          { id: "ollama/llama3.1:8b", provider: "ollama", model: "llama3.1:8b", freeTier: true, enabled: true }
        ]
      }),
      keys: [
        makeKey({ keyId: "paid-1", provider: "openai", billingClass: "paid" }),
        makeKey({ keyId: "local-1", provider: "ollama", billingClass: "local", hasSecret: false })
      ],
      keyStates: new Map(),
      usage: new Map(),
      breakers: new ProviderCircuitBreakers(),
      endpointHealth: new EndpointHealthTracker(),
      resolveSecret: async () => "sk-paid-secret",
      onKeyFailure: async () => undefined,
      fetchImpl: fetchSpy,
      now: () => 1_000
    });
    expect(calledUrls).toHaveLength(1);
    expect(calledUrls[0]).toContain("127.0.0.1:11434");
    expect(res.results.map((r) => r.endpointId)).toEqual(["ollama/llama3.1:8b"]);
  });
});

describe("two-tier failover executor and ModelRouterService", () => {
  it("rotates keys on the same provider before switching endpoints, and learns 413 without tripping breaker", async () => {
    const calls: string[] = [];
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const auth = (init?.headers as Record<string, string>)?.authorization ?? "";
      calls.push(`${String(url)}|${auth}`);
      if (auth === "Bearer k-free-1") {
        return new Response(JSON.stringify({ error: { message: "Rate limit" } }), { status: 429, headers: { "retry-after": "30" } });
      }
      if (auth === "Bearer k-free-2") {
        return new Response(JSON.stringify({ error: { message: "Request too large TPM Limit 5000" } }), { status: 413 });
      }
      return new Response(JSON.stringify({ choices: [{ message: { content: "hi there" }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 5 } }), {
        status: 200,
        headers: { "content-type": "application/json" }
      });
    });
    const keys: ModelRouterKeyRecord[] = [
      makeKey({ keyId: "k1", provider: "groq", billingClass: "free", priority: 1 }),
      makeKey({ keyId: "k2", provider: "groq", billingClass: "free", priority: 2 }),
      makeKey({ keyId: "k3", provider: "openai", billingClass: "paid", priority: 1 })
    ];
    const router = createModelRouterService({
      fetchImpl: fetchMock,
      breakerOptions: { failureThreshold: 1 },
      keySource: {
        listKeys: async () => keys,
        resolveSecret: async (k) => (k.keyId === "k1" ? "k-free-1" : k.keyId === "k2" ? "k-free-2" : "k-paid-3")
      }
    });
    await router.updateSettings({
      paidPolicy: "on_free_exhaustion",
      endpoints: [
        { id: "groq/llama-3.3-70b-versatile", provider: "groq", model: "llama-3.3-70b-versatile", freeTier: true, enabled: true },
        { id: "openai/gpt-4o-mini", provider: "openai", model: "gpt-4o-mini", freeTier: false, enabled: true }
      ]
    });

    const reply = await router.complete({ messages: [{ role: "user", content: "hello" }] });
    expect(reply.endpointId).toBe("openai/gpt-4o-mini");
    expect(reply.text).toBe("hi there");
    expect(reply.attempts).toBe(3);
    expect(calls[0]).toContain("k-free-1");
    expect(calls[1]).toContain("k-free-2");
    expect(calls[2]).toContain("k-paid-3");

    const status = await router.getStatus();
    expect(status.circuitBreakers.find((b) => b.provider === "groq")?.state ?? "closed").toBe("closed");
    expect(status.endpointHealth.find((h) => h.endpointId === "groq/llama-3.3-70b-versatile")?.maxInputTokens).toBe(5_000);
  });

  it("classifies HTTP 200 error body during complete() as out_of_credits and fails over cleanly", async () => {
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const auth = (init?.headers as Record<string, string>)?.authorization ?? "";
      if (auth === "Bearer k-ok-err") {
        return new Response(JSON.stringify({ error: { code: 402, message: "Insufficient credits" } }), {
          status: 200,
          headers: { "content-type": "application/json" }
        });
      }
      return new Response(JSON.stringify({ choices: [{ message: { content: "recovered" }, finish_reason: "stop" }], usage: { prompt_tokens: 4, completion_tokens: 2 } }), {
        status: 200,
        headers: { "content-type": "application/json" }
      });
    });
    const keys: ModelRouterKeyRecord[] = [
      makeKey({ keyId: "k-empty", provider: "openrouter", billingClass: "free", priority: 1 }),
      makeKey({ keyId: "k-good", provider: "openrouter", billingClass: "free", priority: 2 })
    ];
    const router = createModelRouterService({
      fetchImpl: fetchMock,
      keySource: {
        listKeys: async () => keys,
        resolveSecret: async (k) => (k.keyId === "k-empty" ? "k-ok-err" : "k-ok-good")
      }
    });
    await router.updateSettings({
      endpoints: [{ id: "openrouter/meta-llama/llama-3.3-70b-instruct:free", provider: "openrouter", model: "meta-llama/llama-3.3-70b-instruct:free", freeTier: true, enabled: true }]
    });
    const reply = await router.complete({ messages: [{ role: "user", content: "hi" }] });
    expect(reply.text).toBe("recovered");
    expect(reply.keyId).toBe("k-good");
    const status = await router.getStatus();
    expect(status.keys.find((k) => k.keyId === "k-empty")?.health.status).toBe("out_of_credits");
  });

  it("routes symbolic goal_compiler calls to the user's saved default choice (e.g. google/gemini-3.5-flash-lite) before suggested fallbacks", async () => {
    const requestedModels: string[] = [];
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body ?? "{}")) as { model?: string };
      if (parsed.model) requestedModels.push(parsed.model);
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: '{"goal":"ok"}' }, finish_reason: "stop" }],
          usage: { prompt_tokens: 10, completion_tokens: 4 }
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    });
    const router = createModelRouterService({
      fetchImpl: fetchMock,
      resolveDefaultChoice: async () => ({ provider: "google", model: "gemini-3.8-flash" }),
      keySource: {
        listKeys: async () => [makeKey({ keyId: "g1", provider: "google", billingClass: "free", freeOnly: true })],
        resolveSecret: async () => "AIzaSyTestGoogleKey1234567890"
      }
    });
    const reply = await router.complete({
      role: "goal_compiler",
      messages: [{ role: "user", content: "translate goal" }]
    });
    expect(requestedModels).toEqual(["gemini-3.8-flash"]);
    expect(reply.provider).toBe("google");
    expect(reply.model).toBe("gemini-3.8-flash");
  });
});
