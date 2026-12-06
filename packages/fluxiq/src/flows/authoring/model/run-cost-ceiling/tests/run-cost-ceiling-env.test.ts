import { afterEach, describe, expect, it, vi } from "vitest";
import { FLUXNODE_DEFAULT_BUDGET_USD } from "@fluxiq/contracts/fluxnode";
import { bindAutomationStudioServerSettings, runWithAutomationStudioRunSettings } from "../../../../../runtime/run-settings/index.ts";
import { resolveAutomationStudioLlmRunCostCeilingUsd, resolveAutomationStudioLlmTestRunCostCeilingUsd } from "../index.ts";

afterEach(() => {
  bindAutomationStudioServerSettings({});
  vi.unstubAllEnvs();
});

describe("run cost ceiling from server and run settings", () => {
  it("defaults to no ceiling and the one $0.25 default budget, ignoring legacy environment variables", () => {
    vi.stubEnv("FLUXIQ_LLM_RUN_COST_CEILING_SCOPE", "test");
    vi.stubEnv("FLUXIQ_LLM_RUN_COST_CEILING_USD", "0.05");
    expect(resolveAutomationStudioLlmTestRunCostCeilingUsd()).toBeUndefined();
    expect(resolveAutomationStudioLlmRunCostCeilingUsd()).toBe(FLUXNODE_DEFAULT_BUDGET_USD);
  });

  it.each([0, 0.05, 0.5, 1, 10])("honors budgetCeilingUsd=%s from the server settings layer", (value) => {
    bindAutomationStudioServerSettings({ values: { budgetCeilingUsd: value }, from: "fluxiq.settings.json" });
    expect(resolveAutomationStudioLlmTestRunCostCeilingUsd()).toBe(value);
    expect(resolveAutomationStudioLlmRunCostCeilingUsd()).toBe(value);
  });

  it("reads budgetCeilingUsd from the current run's settings frame over the server layer", () => {
    bindAutomationStudioServerSettings({ values: { budgetCeilingUsd: 2 } });
    const seen = runWithAutomationStudioRunSettings({ budgetCeilingUsd: { value: 0.12, setBy: "run" } }, () => ({
      testCeiling: resolveAutomationStudioLlmTestRunCostCeilingUsd(),
      runCeiling: resolveAutomationStudioLlmRunCostCeilingUsd()
    }));
    expect(seen).toEqual({ testCeiling: 0.12, runCeiling: 0.12 });
    expect(resolveAutomationStudioLlmTestRunCostCeilingUsd()).toBe(2);
  });

  it("reads budgetUsd from the server layer when budgetCeilingUsd is unset", () => {
    bindAutomationStudioServerSettings({ values: { budgetUsd: 1.5 }, from: "fluxiq.settings.json" });
    expect(resolveAutomationStudioLlmTestRunCostCeilingUsd()).toBeUndefined();
    expect(resolveAutomationStudioLlmRunCostCeilingUsd()).toBe(1.5);
  });
});
