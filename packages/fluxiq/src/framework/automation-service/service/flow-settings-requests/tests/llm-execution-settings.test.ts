// Covers ../llm-execution-settings.ts and ../update.ts.

import { describe, expect, it, vi } from "vitest";

import { assertFlowLlmExecutionSettings, updateFlowSettingsForRequest } from "../index.ts";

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
      { tokenLimits: { maxInputTokens: 8000, maxOutputTokens: 2000, maxTotalTokens: 10000 } },
      { timeoutMs: 20000 },
      { retryCount: 0 },
      { maxCalls: 1 },
      { tokenLimits: { maxInputTokens: 8000, maxOutputTokens: 2000, maxTotalTokens: 10000 }, maxCalls: 1, timeoutMs: 20000, maxEstimatedCostUsd: 0.25, retryCount: 0 },
      {},
      null
    ]) expect(() => assertFlowLlmExecutionSettings({ ...valid, llmExecutionSettings: execution })).toThrow(/no longer a Flow setting/);
  });

  it("refuses llmExecutionSettings on update-flow-settings without saving, and drops any legacy copy on ordinary saves", async () => {
    const legacyExecution = { tokenLimits: { maxInputTokens: 8000, maxOutputTokens: 2000, maxTotalTokens: 10000 }, maxCalls: 1, timeoutMs: 20000, maxEstimatedCostUsd: 0.25, retryCount: 0 };
    let stored: any = { flowId: "flow.1", metadata: { llmProvider: "deepseek", llmModel: "deepseek-flash", llmExecutionSettings: legacyExecution } };
    const saveFlow = vi.fn(async (input: { flow: unknown }) => { stored = input.flow; });
    const service = {
      getFlow: async () => stored,
      saveFlow,
      getFlowMetadataDetail: async () => ({ flowId: "flow.1", settings: { llm: { provider: "deepseek", model: "deepseek-v4-pro" } } })
    } as unknown as Parameters<typeof updateFlowSettingsForRequest>[0];

    await expect(updateFlowSettingsForRequest(service, "project.1", "flow.1", {
      flow: { metadata: { ...valid, llmExecutionSettings: { maxEstimatedCostUsd: 0.25 } } }
    })).rejects.toThrow(/no longer a Flow setting/);
    expect(saveFlow).not.toHaveBeenCalled();

    await updateFlowSettingsForRequest(service, "project.1", "flow.1", {
      flow: { metadata: { llmProvider: "deepseek", llmModel: "deepseek-v4-pro" } }
    });
    expect(saveFlow).toHaveBeenCalledTimes(1);
    expect(stored.metadata).not.toHaveProperty("llmExecutionSettings");
    expect(stored.metadata).toMatchObject({ llmProvider: "deepseek", llmModel: "deepseek-v4-pro" });
  });
});
