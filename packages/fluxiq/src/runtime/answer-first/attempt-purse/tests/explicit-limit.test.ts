// Which Flow limit the attempt's purse honours: only one a person marked chosen.
import { afterEach, describe, expect, it } from "vitest";
import { bindAutomationStudioServerSettings, runWithAutomationStudioRunSettings } from "../../../run-settings/index.ts";
import { AUTOMATION_STUDIO_COST_LIMIT_CHOSEN_KEY, automationStudioAnswerFirstBudgetUsd, automationStudioAnswerFirstExplicitLimitUsd } from "../index.ts";

afterEach(() => bindAutomationStudioServerSettings({}));

const flow = (limit: number, chosen?: boolean) => ({ adaptationPolicySettings: { maxEstimatedCostUsdPerRun: limit, ...(chosen === undefined ? {} : { [AUTOMATION_STUDIO_COST_LIMIT_CHOSEN_KEY]: chosen }) } });
const budget = (settings: Record<string, unknown> | undefined) => automationStudioAnswerFirstBudgetUsd({ flowSetting: automationStudioAnswerFirstExplicitLimitUsd(settings) });

describe("the explicit Flow limit", () => {
  it("reads a stored value with no marker as no limit, so the attempt gets the default", () => {
    expect(automationStudioAnswerFirstExplicitLimitUsd(flow(0.25))).toBeUndefined();
    expect(automationStudioAnswerFirstExplicitLimitUsd(flow(0.1))).toBeUndefined();
    expect(budget(flow(0.1))).toBe(0.25);
  });
  it("holds a limit a person chose", () => {
    expect(automationStudioAnswerFirstExplicitLimitUsd(flow(0.1, true))).toBe(0.1);
    expect(budget(flow(0.1, true))).toBe(0.1);
    expect(budget(flow(0.25, true))).toBe(0.25);
  });
  it("reads a Flow-scoped budgetCeilingUsd from the run's settings frame when metadata has none", () => {
    const limit = runWithAutomationStudioRunSettings({ budgetCeilingUsd: { value: 0.14, setBy: "project", from: "flow:f1" } }, () => automationStudioAnswerFirstExplicitLimitUsd({}));
    expect(limit).toBe(0.14);
  });
  it("does not raise the default for a higher limit", () => {
    expect(budget(flow(9, true))).toBe(0.25);
  });
  it("lets a server-layer budgetCeilingUsd hold lower", () => {
    bindAutomationStudioServerSettings({ values: { budgetCeilingUsd: 0.1 }, from: "fluxiq.settings.json" });
    expect(budget(flow(0.25))).toBe(0.1);
    expect(budget(flow(0.25, true))).toBe(0.1);
  });
  it("reads a record with no policy, no limit, a false marker or a bad value as no limit", () => {
    expect(automationStudioAnswerFirstExplicitLimitUsd(undefined)).toBeUndefined();
    expect(automationStudioAnswerFirstExplicitLimitUsd({})).toBeUndefined();
    expect(automationStudioAnswerFirstExplicitLimitUsd({ adaptationPolicySettings: { preset: "x" } })).toBeUndefined();
    expect(automationStudioAnswerFirstExplicitLimitUsd(flow(0.25, false))).toBeUndefined();
    expect(automationStudioAnswerFirstExplicitLimitUsd(flow(-1, true))).toBeUndefined();
    expect(automationStudioAnswerFirstExplicitLimitUsd({ adaptationPolicySettings: { maxEstimatedCostUsdPerRun: "1", [AUTOMATION_STUDIO_COST_LIMIT_CHOSEN_KEY]: true } })).toBeUndefined();
  });
});
