import { describe, expect, it } from "vitest";
import { automationStudioKeyedProviderResolution } from "../keyed-provider-resolution.ts";
import { AUTOMATION_STUDIO_LLM_DEFAULT_REPLY_TOKENS } from "../harness/index.ts";
import { AUTOMATION_STUDIO_LLM_MAX_TIMEOUT_MS } from "../provider-contract.ts";

// Core's model setup for one model on one key, which a host holding a key itself binds (t1146): the host says the model
// and how to get the key, and nothing else; no money and nothing about caching is its to set.
const noKey = async (): Promise<string> => { throw new Error("No call is made."); };

describe("Core's model setup for one model on one key", () => {
  it("builds the model's own provider, sized to its window, with Core's timeout and no money", () => {
    const resolution = automationStudioKeyedProviderResolution({ model: "claude-sonnet-5-5", resolveSecret: noKey });
    expect(resolution.provider.metadata).toMatchObject({ provider: "anthropic", model: "claude-sonnet-5-5" });
    expect(resolution.tokenLimits).toEqual({ maxInputTokens: 1_000_000 - AUTOMATION_STUDIO_LLM_DEFAULT_REPLY_TOKENS, maxOutputTokens: AUTOMATION_STUDIO_LLM_DEFAULT_REPLY_TOKENS, maxTotalTokens: 1_000_000 });
    expect(resolution.timeoutMs).toBe(AUTOMATION_STUDIO_LLM_MAX_TIMEOUT_MS);
    expect(Object.keys(resolution).sort()).toEqual(["provider", "timeoutMs", "tokenLimits"]);
  });

  it("prices a call its cache serves part of at the cache-read rate, and holds the worst case otherwise", () => {
    const { provider } = automationStudioKeyedProviderResolution({ model: "claude-sonnet-5-5", resolveSecret: noKey });
    // Sonnet 5.5: $2 input, $10 output, $0.10 a cache read, $2.50 a five-minute cache write, per million tokens.
    expect(provider.estimateCostUsd!({ inputTokens: 20_000, outputTokens: 200 })).toBeCloseTo((20_000 * 2.5 + 200 * 10) / 1e6, 9);
    expect(provider.estimateCostUsd!({ inputTokens: 20_000, outputTokens: 200, cacheHitInputTokens: 16_000 })).toBeCloseTo((4_000 * 2 + 16_000 * 0.1 + 200 * 10) / 1e6, 9);
  });

  it("takes a DeepSeek model on DeepSeek's provider, and refuses a model Core does not know", () => {
    expect(automationStudioKeyedProviderResolution({ model: "deepseek-flash", resolveSecret: noKey }).provider.metadata).toMatchObject({ provider: "deepseek", model: "deepseek-flash" });
    expect(() => automationStudioKeyedProviderResolution({ model: "gpt-unknown", resolveSecret: noKey })).toThrow(/not one of Core's models/u);
  });
});
