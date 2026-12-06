// The attempt's purse: the one default budget, what a caller's budget and the two ceilings do to
// it, and a judge call kept payable when decisions are refused.

import { afterEach, describe, expect, it, vi } from "vitest";
import { FLUXNODE_DEFAULT_BUDGET_USD } from "@fluxiq/contracts/fluxnode";
import { AutomationStudioLlmBuildPurse } from "../../../llm/build-purse/index.ts";
import { bindAutomationStudioServerSettings } from "../../../run-settings/index.ts";
import { automationStudioAnswerFirstBudgetUsd, automationStudioAnswerFirstKeepBackJudge } from "../index.ts";

afterEach(() => {
  bindAutomationStudioServerSettings({});
  vi.unstubAllEnvs();
});

describe("budget", () => {
  it("is the settings registry's one default, $0.25 per task, with nothing explicit", () => {
    expect(FLUXNODE_DEFAULT_BUDGET_USD).toBe(0.25);
    expect(automationStudioAnswerFirstBudgetUsd()).toBe(0.25);
  });
  it("holds an explicit lower Flow setting", () => {
    expect(automationStudioAnswerFirstBudgetUsd({ flowSetting: 0.1 })).toBe(0.1);
  });
  it("does not raise the default for a higher setting", () => {
    expect(automationStudioAnswerFirstBudgetUsd({ flowSetting: 9 })).toBe(0.25);
  });
  it("reads budgetUsd and budgetCeilingUsd from the server settings layer", () => {
    bindAutomationStudioServerSettings({ values: { budgetCeilingUsd: 0.2 }, from: "fluxiq.settings.json" });
    expect(automationStudioAnswerFirstBudgetUsd()).toBe(0.2);
    bindAutomationStudioServerSettings({ values: { budgetUsd: 1.5 }, from: "fluxiq.settings.json" });
    expect(automationStudioAnswerFirstBudgetUsd()).toBe(1.5);
  });
  it("ignores legacy cost ceiling environment variables", () => {
    vi.stubEnv("FLUXIQ_LLM_RUN_COST_CEILING_SCOPE", "test");
    vi.stubEnv("FLUXIQ_LLM_RUN_COST_CEILING_USD", "0.05");
    expect(automationStudioAnswerFirstBudgetUsd()).toBe(0.25);
  });
  it("takes the lowest of the explicit limits", () => {
    bindAutomationStudioServerSettings({ values: { budgetCeilingUsd: 0.2 }, from: "fluxiq.settings.json" });
    expect(automationStudioAnswerFirstBudgetUsd({ flowSetting: 0.15 })).toBe(0.15);
  });
});

describe("a caller's budget", () => {
  it("replaces the default, above it as well as below", () => {
    expect(automationStudioAnswerFirstBudgetUsd({ callerUsd: 12 })).toBe(12);
    expect(automationStudioAnswerFirstBudgetUsd({ callerUsd: 1 })).toBe(1);
    expect(automationStudioAnswerFirstBudgetUsd({ callerUsd: 0.1 })).toBe(0.1);
    expect(automationStudioAnswerFirstBudgetUsd({ callerUsd: 0 })).toBe(0);
  });
  it("is still held lower by a Flow's chosen limit and budgetCeilingUsd", () => {
    expect(automationStudioAnswerFirstBudgetUsd({ callerUsd: 12, flowSetting: 2 })).toBe(2);
    bindAutomationStudioServerSettings({ values: { budgetCeilingUsd: 0.5 }, from: "fluxiq.settings.json" });
    expect(automationStudioAnswerFirstBudgetUsd({ callerUsd: 12 })).toBe(0.5);
  });
  it("is no budget when it is not a finite amount of at least 0, and the default stands", () => {
    for (const callerUsd of [Number.NaN, Number.POSITIVE_INFINITY, -1]) expect(automationStudioAnswerFirstBudgetUsd({ callerUsd }), String(callerUsd)).toBe(0.25);
  });
});

describe("judge reserve", () => {
  const price = (inputTokens: number, outputTokens: number) => inputTokens * 1e-6 + outputTokens * 4e-6; // 8,000 in + 1,250 out = $0.013
  const decision = { projectedCostUsd: 0.01, estimatedInputTokens: 100, maxOutputTokens: 750, price };

  it("refuses decisions that would eat the judge's share, and still pays the judge", () => {
    const purse = new AutomationStudioLlmBuildPurse({ ceilingUsd: 0.05 });
    automationStudioAnswerFirstKeepBackJudge(purse);
    const first = purse.hold(decision);
    expect(first.ok).toBe(true);
    if (first.ok) first.hold.settle({ estimatedCostUsd: 0.03 });
    expect(purse.hold(decision).ok).toBe(false);
    expect(purse.judgingHoldUsd()).toBeCloseTo(0.013, 6);
    const judge = purse.hold({ ...decision, projectedCostUsd: 0.012, judge: true });
    expect(judge.ok).toBe(true);
  });

  it("is sized larger for a bigger summary", () => {
    const small = new AutomationStudioLlmBuildPurse({ ceilingUsd: 1 });
    const large = new AutomationStudioLlmBuildPurse({ ceilingUsd: 1 });
    automationStudioAnswerFirstKeepBackJudge(small);
    automationStudioAnswerFirstKeepBackJudge(large, { summaryInputTokens: 30_000 });
    small.hold(decision);
    expect(small.judgingHoldUsd()).toBeCloseTo(0.013, 6);
    large.hold(decision);
    expect(large.judgingHoldUsd()).toBeCloseTo(0.035, 6);
  });
});
