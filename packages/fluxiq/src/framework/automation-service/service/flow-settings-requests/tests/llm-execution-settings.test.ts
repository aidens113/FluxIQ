// Covers ../llm-execution-settings.ts.

import { describe, expect, it } from "vitest";

import { assertFlowLlmExecutionSettings } from "../index.ts";

describe("Flow LLM settings API validation", () => {
  const valid = { llmProvider: "deepseek", llmModel: "deepseek-flash" };

  it("accepts a supported provider and model", () => {
    expect(() => assertFlowLlmExecutionSettings(valid)).not.toThrow();
  });

  it("accepts Claude settings and rejects explicit cross-provider model binding", () => {
    expect(() => assertFlowLlmExecutionSettings({ ...valid, llmProvider: "anthropic", llmModel: "claude-sonnet-5-5" })).not.toThrow();
    expect(() => assertFlowLlmExecutionSettings({ ...valid, llmProvider: "deepseek", llmModel: "claude-sonnet-5-5" })).toThrow(/does not belong/);
    expect(() => assertFlowLlmExecutionSettings({ ...valid, llmProvider: "anthropic" })).toThrow(/does not belong/);
  });

  it("rejects unsupported providers", () => {
    expect(() => assertFlowLlmExecutionSettings({ ...valid, llmProvider: "openai" })).toThrow(/DeepSeek/);
  });

  // t1149: no run read the per-request cost, token, timeout, retry or call limits a Flow
  // stored; a run's money is its purse. The request refuses them as unknown.
  it("refuses the per-request execution settings, whatever they hold", () => {
    for (const execution of [
      { maxEstimatedCostUsd: 0.25 },
      { tokenLimits: { maxInputTokens: 8000, maxOutputTokens: 2000, maxTotalTokens: 10000 }, maxCalls: 1, timeoutMs: 20000, maxEstimatedCostUsd: 0.25, retryCount: 0 },
      {}
    ]) expect(() => assertFlowLlmExecutionSettings({ ...valid, llmExecutionSettings: execution })).toThrow(/no longer a Flow setting/);
  });
});
