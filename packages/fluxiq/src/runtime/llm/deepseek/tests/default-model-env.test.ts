// Core's default model is read at call time from the `model` setting in server/run settings,
// defaulting to `deepseek-flash` when unset, and ignoring legacy `FLUXIQ_LLM_DEFAULT_MODEL`.

import type { AutomationStudioSessionKeyPorts } from "../session-key.ts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bindAutomationStudioServerSettings, runWithAutomationStudioRunSettings } from "../../../run-settings/index.ts";
import { createAutomationStudioSessionKeyProviderResolver } from "../../session-key-provider.ts";
import { estimateAutomationStudioDeepSeekCostUsd } from "../pricing.ts";
import {
  AUTOMATION_STUDIO_DEEPSEEK_BUILT_IN_DEFAULT_MODEL,
  AUTOMATION_STUDIO_DEEPSEEK_MODELS,
  automationStudioLlmNamedDefaultModel,
  resolveAutomationStudioDeepSeekModel,
  resolveAutomationStudioLlmDefaultModel
} from "../models.ts";
import { automationStudioLlmProviderDefaultModel } from "../../models/index.ts";

const unusedPorts: AutomationStudioSessionKeyPorts = {
  snapshot: async () => ({ keys: [] }),
  createUseAuthorization: async () => { throw new Error("This test never releases a key."); },
  revealKeyWithAuthorization: async () => { throw new Error("This test never reveals a key."); },
  revokeRevealAuthorization: () => undefined
};

afterEach(() => {
  bindAutomationStudioServerSettings({});
  vi.unstubAllEnvs();
});

describe("the default model setting", () => {
  it("defaults to deepseek-flash and ignores legacy FLUXIQ_LLM_DEFAULT_MODEL", () => {
    vi.stubEnv("FLUXIQ_LLM_DEFAULT_MODEL", "deepseek-v4-pro");
    expect(AUTOMATION_STUDIO_DEEPSEEK_BUILT_IN_DEFAULT_MODEL).toBe("deepseek-flash");
    expect(automationStudioLlmNamedDefaultModel()).toBeUndefined();
    expect(resolveAutomationStudioLlmDefaultModel()).toBe("deepseek-flash");
    expect(resolveAutomationStudioLlmDefaultModel(undefined)).toBe("deepseek-flash");
    expect(resolveAutomationStudioLlmDefaultModel("  ")).toBe("deepseek-flash");
  });

  it("takes any configured model that is set", () => {
    for (const model of AUTOMATION_STUDIO_DEEPSEEK_MODELS) expect(resolveAutomationStudioLlmDefaultModel(model)).toBe(model);
    expect(resolveAutomationStudioLlmDefaultModel(" deepseek-v4-pro ")).toBe("deepseek-v4-pro");
  });

  it.each(["gpt-9", "deepseek-chat", "DEEPSEEK-FLASH", "deepseek-v4-flash"])("refuses %s instead of falling back", (value) => {
    expect(() => resolveAutomationStudioLlmDefaultModel(value)).toThrow(/Setting "model"/u);
  });
});

describe("the default model is read at call time from server and run settings", () => {
  it("reaches DeepSeek resolution, pricing, and the session-key resolver when set in the server layer", () => {
    bindAutomationStudioServerSettings({ values: { model: "deepseek-v4-pro" }, from: "fluxiq.settings.json" });
    expect(automationStudioLlmNamedDefaultModel()).toBe("deepseek-v4-pro");
    expect(automationStudioLlmProviderDefaultModel("deepseek")).toBe("deepseek-v4-pro");
    expect(resolveAutomationStudioDeepSeekModel(undefined)).toBe("deepseek-v4-pro");
    expect(resolveAutomationStudioDeepSeekModel(null)).toBe("deepseek-v4-pro");
    // A model the caller names still wins.
    expect(resolveAutomationStudioDeepSeekModel("deepseek-flash")).toBe("deepseek-flash");
    const resolve = createAutomationStudioSessionKeyProviderResolver({ ports: unusedPorts });
    const caller = { actorUserId: "user-1", actorSessionId: "session-1" };
    expect(resolve({ projectId: "p", flowId: "f", caller })?.provider.metadata).toMatchObject({ provider: "deepseek", model: "deepseek-v4-pro" });
    expect(resolve({ projectId: "p", flowId: "f", caller, modelId: "deepseek-flash" })?.provider.metadata).toMatchObject({ model: "deepseek-flash" });
    // Priced at the model it calls, not at deepseek-flash's rates.
    expect(estimateAutomationStudioDeepSeekCostUsd(1_000, 1_000)).toBe(estimateAutomationStudioDeepSeekCostUsd(1_000, 1_000, 0, "deepseek-v4-pro"));
    expect([0.00528, 0.00264]).toContain(resolve({ projectId: "p", flowId: "f", caller })?.provider.estimateCostUsd?.({ inputTokens: 1_000, outputTokens: 1_000 }));
  });

  it("reads an invalid server-layer model as an error at call time", () => {
    bindAutomationStudioServerSettings({ values: { model: "gpt-9" } });
    expect(() => resolveAutomationStudioLlmDefaultModel()).toThrow(/Setting "model" must name a configured DeepSeek or Anthropic/u);
  });

  it("accepts a Claude default without changing DeepSeek's built-in provider default", () => {
    bindAutomationStudioServerSettings({ values: { model: "claude-sonnet-5-5" }, from: "fluxiq.settings.json" });
    expect(resolveAutomationStudioLlmDefaultModel()).toBe("claude-sonnet-5-5");
    expect(automationStudioLlmProviderDefaultModel("anthropic")).toBe("claude-sonnet-5-5");
    expect(automationStudioLlmProviderDefaultModel("deepseek")).toBe("deepseek-flash");
    const resolve = createAutomationStudioSessionKeyProviderResolver({ ports: unusedPorts });
    expect(resolve({ projectId: "p", flowId: "f", caller: { actorUserId: "u", actorSessionId: "s" } })?.provider.metadata).toMatchObject({ provider: "anthropic", model: "claude-sonnet-5-5" });
  });

  it("lets a run's settings frame override the server layer at call time", () => {
    bindAutomationStudioServerSettings({ values: { model: "deepseek-v4-pro" } });
    const inRun = runWithAutomationStudioRunSettings({ model: { value: "claude-sonnet-5-5", setBy: "run" } }, () => resolveAutomationStudioLlmDefaultModel());
    expect(inRun).toBe("claude-sonnet-5-5");
    expect(resolveAutomationStudioLlmDefaultModel()).toBe("deepseek-v4-pro");
  });
});
