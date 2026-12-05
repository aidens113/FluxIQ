import { describe, expect, it } from "vitest";
import { FLUXNODE_DEFAULT_BUDGET_USD } from "@fluxiq/contracts/fluxnode";
import { AUTOMATION_STUDIO_LLM_RUN_COST_CEILING_ENV, AUTOMATION_STUDIO_LLM_RUN_COST_CEILING_SCOPE_ENV, resolveAutomationStudioLlmRunCostCeilingUsd, resolveAutomationStudioLlmTestRunCostCeilingUsd } from "../index.ts";

const testEnv = (value?: string) => ({ [AUTOMATION_STUDIO_LLM_RUN_COST_CEILING_SCOPE_ENV]: "test", [AUTOMATION_STUDIO_LLM_RUN_COST_CEILING_ENV]: value });

describe("isolated test runtime ceiling", () => {
  it("outside a test reads the one default budget, whatever the test knob says, even malformed", () => {
    expect(resolveAutomationStudioLlmRunCostCeilingUsd({})).toBe(FLUXNODE_DEFAULT_BUDGET_USD);
    for (const value of ["0.1", "0.05", "bad"]) expect(resolveAutomationStudioLlmRunCostCeilingUsd({ [AUTOMATION_STUDIO_LLM_RUN_COST_CEILING_ENV]: value })).toBe(FLUXNODE_DEFAULT_BUDGET_USD);
    expect(resolveAutomationStudioLlmRunCostCeilingUsd({ ...testEnv("0.1"), [AUTOMATION_STUDIO_LLM_RUN_COST_CEILING_SCOPE_ENV]: "production" })).toBe(FLUXNODE_DEFAULT_BUDGET_USD);
  });
  it("has no test ceiling when an isolated test runtime sets none: the one default budget stands", () => {
    expect(resolveAutomationStudioLlmTestRunCostCeilingUsd(testEnv())).toBeUndefined();
    expect(resolveAutomationStudioLlmTestRunCostCeilingUsd(testEnv("  "))).toBeUndefined();
    expect(resolveAutomationStudioLlmRunCostCeilingUsd(testEnv())).toBe(FLUXNODE_DEFAULT_BUDGET_USD);
    expect(resolveAutomationStudioLlmRunCostCeilingUsd(testEnv("  "))).toBe(FLUXNODE_DEFAULT_BUDGET_USD);
  });
  it.each(["0.05", "0.5", " 1 ", "10"])("honors a configured test ceiling %s", (value) => {
    expect(resolveAutomationStudioLlmRunCostCeilingUsd(testEnv(value))).toBe(Number(value));
  });
  it.each(["0", "-1", "abc", "$0.10", "1e-1", "11", "NaN"])("rejects malformed active test configuration %s", (value) => {
    expect(() => resolveAutomationStudioLlmRunCostCeilingUsd(testEnv(value))).toThrow(/FLUXIQ_LLM_RUN_COST_CEILING_USD/u);
  });
});
