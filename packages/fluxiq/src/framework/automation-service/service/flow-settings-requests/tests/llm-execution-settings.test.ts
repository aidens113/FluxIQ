// Covers ../llm-execution-settings.ts.

import { describe, expect, it } from "vitest";

import { AUTOMATION_STUDIO_LLM_RUN_COST_CEILING_MAX_USD } from "../../../../../flows/authoring/model/index.ts";
import { assertFlowLlmExecutionSettings } from "../index.ts";

describe("Flow LLM execution settings API validation", () => {
  const valid = {
    llmProvider: "deepseek",
    llmModel: "deepseek-flash",
    llmExecutionSettings: {
      tokenLimits: { maxInputTokens: 8000, maxOutputTokens: 2000, maxTotalTokens: 10000 },
      maxCalls: 1,
      timeoutMs: 20000,
      maxEstimatedCostUsd: 0.25,
      retryCount: 0
    }
  };

  it("accepts any whole call count, past the old ceiling of 250: nothing reads it (t1131)", () => {
    expect(() => assertFlowLlmExecutionSettings(valid)).not.toThrow();
    expect(() => assertFlowLlmExecutionSettings({ ...valid, llmExecutionSettings: { ...valid.llmExecutionSettings, maxCalls: 8 } })).not.toThrow();
    // An iterating recovery needs more than the eight calls the old ceiling allowed.
    expect(() => assertFlowLlmExecutionSettings({ ...valid, llmExecutionSettings: { ...valid.llmExecutionSettings, maxCalls: 9 } })).not.toThrow();
    expect(() => assertFlowLlmExecutionSettings({ ...valid, llmExecutionSettings: { ...valid.llmExecutionSettings, maxCalls: 251 } })).not.toThrow();
    expect(() => assertFlowLlmExecutionSettings({ ...valid, llmExecutionSettings: { ...valid.llmExecutionSettings, maxCalls: 100_000 } })).not.toThrow();
    expect(() => assertFlowLlmExecutionSettings({ ...valid, llmExecutionSettings: { ...valid.llmExecutionSettings, timeoutMs: 25_000 } })).not.toThrow();
  });

  it("t1131 finding 17: a call count is optional, and absent means no count", () => {
    const { maxCalls: _count, ...without } = valid.llmExecutionSettings;
    expect(() => assertFlowLlmExecutionSettings({ ...valid, llmExecutionSettings: without })).not.toThrow();
    expect(() => assertFlowLlmExecutionSettings({ ...valid, llmExecutionSettings: { ...without, maxCalls: Number.MAX_SAFE_INTEGER + 1 } })).toThrow(/limit/);
  });

  it("accepts Claude settings and rejects explicit cross-provider model binding", () => {
    expect(() => assertFlowLlmExecutionSettings({ ...valid, llmProvider: "anthropic", llmModel: "claude-sonnet-5-5" })).not.toThrow();
    expect(() => assertFlowLlmExecutionSettings({ ...valid, llmProvider: "deepseek", llmModel: "claude-sonnet-5-5" })).toThrow(/does not belong/);
    expect(() => assertFlowLlmExecutionSettings({ ...valid, llmProvider: "anthropic" })).toThrow(/does not belong/);
  });

  it("rejects unsupported providers, oversized totals, calls, retries, timeout, and cost", () => {
    expect(() => assertFlowLlmExecutionSettings({ ...valid, llmProvider: "openai" })).toThrow(/DeepSeek/);
    // The bound is the model's context window, 1,000,000 tokens: 64,001 is a legal setting now.
    expect(() => assertFlowLlmExecutionSettings({ ...valid, llmExecutionSettings: { ...valid.llmExecutionSettings, tokenLimits: { maxInputTokens: 992_000, maxOutputTokens: 8_000, maxTotalTokens: 1_000_000 } } })).not.toThrow();
    expect(() => assertFlowLlmExecutionSettings({ ...valid, llmExecutionSettings: { ...valid.llmExecutionSettings, tokenLimits: { ...valid.llmExecutionSettings.tokenLimits, maxTotalTokens: 1_000_001 } } })).toThrow(/limit/);
    expect(() => assertFlowLlmExecutionSettings({ ...valid, llmExecutionSettings: { ...valid.llmExecutionSettings, maxCalls: 0 } })).toThrow(/limit/);
    expect(() => assertFlowLlmExecutionSettings({ ...valid, llmExecutionSettings: { ...valid.llmExecutionSettings, maxCalls: 2.5 } })).toThrow(/limit/);
    expect(() => assertFlowLlmExecutionSettings({ ...valid, llmExecutionSettings: { ...valid.llmExecutionSettings, retryCount: 1 } })).toThrow(/retries/);
    expect(() => assertFlowLlmExecutionSettings({ ...valid, llmExecutionSettings: { ...valid.llmExecutionSettings, timeoutMs: 25001 } })).toThrow(/limit/);
    expect(() => assertFlowLlmExecutionSettings({ ...valid, llmExecutionSettings: { ...valid.llmExecutionSettings, maxEstimatedCostUsd: 0 } })).toThrow(/cost/);
    expect(() => assertFlowLlmExecutionSettings({ ...valid, llmExecutionSettings: { ...valid.llmExecutionSettings, maxEstimatedCostUsd: AUTOMATION_STUDIO_LLM_RUN_COST_CEILING_MAX_USD + 0.01 } })).toThrow(/cost/);
  });

  // Live run run-musq0b1m-0472cfa0 (2026-10-03): the Lab ran a build under a
  // $0.30 ceiling, pinned that limit on the Flow, and this check refused it
  // against a literal $0.25 left from before the ceiling became configurable,
  // after the whole build had been paid for. A Flow may pin any limit the run
  // cost ceiling itself may take.
  it("accepts any cost limit the configurable run cost ceiling may take", () => {
    expect(() => assertFlowLlmExecutionSettings({ ...valid, llmExecutionSettings: { ...valid.llmExecutionSettings, maxEstimatedCostUsd: 0.3 } })).not.toThrow();
    expect(() => assertFlowLlmExecutionSettings({ ...valid, llmExecutionSettings: { ...valid.llmExecutionSettings, maxEstimatedCostUsd: AUTOMATION_STUDIO_LLM_RUN_COST_CEILING_MAX_USD } })).not.toThrow();
  });
});
