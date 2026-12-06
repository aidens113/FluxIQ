// Settings plan E5: verifies that a registry value bound on the file/server layer reaches every
// engine, runtime, and service reader moved onto `runtime/run-settings`.
import { afterEach, describe, expect, it } from "vitest";
import type { AutomationStudioFlowDocument, AutomationStudioFlowNode } from "../../../flows/executable/graph/index.ts";
import { automationStudioNodeRetryPolicy } from "../../../engine/automation/index.ts";
import { automationStudioNodeRetryWaitAllowanceMs, automationStudioRunRetryWaitAllowanceMs } from "../../../engine/automation/defensive/index.ts";
import { automationStudioArrivalPauseMs } from "../../../engine/automation/pacing/index.ts";
import { resolveAutomationStudioLlmRunCostCeilingUsd, resolveAutomationStudioLlmTestRunCostCeilingUsd } from "../../../flows/authoring/model/index.ts";
import { automationStudioAnswerFirstModelResolution } from "../../../framework/automation-service/service/answer-first/task-model/index.ts";
import { AutomationStudioProjectPaths } from "../../../framework/automation-service/service/paths/index.ts";
import { AutomationStudioPersonHumanness } from "../../../framework/automation-service/service/person-humanness/index.ts";
import { automationStudioFlowHumanness, withAutomationStudioCostLimitChoice } from "../../../framework/automation-service/service/flow-settings/index.ts";
import { automationStudioFlowBootstrapCreationPurse } from "../../../framework/automation-service/service/flow-bootstrap-commands/index.ts";
import { automationStudioAnswerFirstBudgetUsd, automationStudioAnswerFirstExplicitLimitUsd } from "../../answer-first/attempt-purse/index.ts";
import { automationStudioAnswerFirstBackoff } from "../../answer-first/keep-going/index.ts";
import { runAutomationStudioLlmHarness, type AutomationStudioLlmProvider, type AutomationStudioLlmTaskRequest } from "../../llm/harness/index.ts";
import { automationStudioLlmRoleRoutedResolution, automationStudioLlmStartingModelId } from "../../llm/role-routing/index.ts";
import { automationStudioLlmNamedDefaultModel, automationStudioLlmProviderDefaultModel, resolveAutomationStudioLlmDefaultModel } from "../../models/catalog/index.ts";
import { automationStudioFlowLessJudge, type AutomationStudioFlowLessSummary } from "../../result-verification/flow-less/index.ts";
import { automationStudioJudgeCriteriaText, automationStudioOverriddenText, bindAutomationStudioServerSettings, runWithAutomationStudioRunSettings } from "../index.ts";

const FROM_FILE = "fluxiq.settings.json";

afterEach(() => bindAutomationStudioServerSettings({}));

describe("file-layer values reach every E5 reader", () => {
  it("reaches engine retry-policy (retries, retryWaits.backoffMs)", () => {
    bindAutomationStudioServerSettings({ values: { retries: 6, "retryWaits.backoffMs": [100, 400] }, from: FROM_FILE });
    const node: AutomationStudioFlowNode = { id: "n1", definitionId: "builtin.policy.action", parameterValues: { outputId: "output.n1" } };
    const flow: AutomationStudioFlowDocument = { flowId: "flow.settings", nodes: [node], edges: [] };
    const policy = automationStudioNodeRetryPolicy(flow, node, {});
    expect(policy).toEqual({ maxAttempts: 7, backoffMs: [100, 400] });
  });

  it("reaches engine defensive/retry-wait (retryWaits.perNodeMs, retryWaits.perRunMs, retries scaling)", () => {
    bindAutomationStudioServerSettings({ values: { "retryWaits.perNodeMs": 12_000, "retryWaits.perRunMs": 45_000 }, from: FROM_FILE });
    expect(automationStudioNodeRetryWaitAllowanceMs()).toBe(12_000);
    expect(automationStudioRunRetryWaitAllowanceMs()).toBe(45_000);
    bindAutomationStudioServerSettings({ values: { retries: 6 }, from: FROM_FILE });
    expect(automationStudioNodeRetryWaitAllowanceMs()).toBe(120_000);
  });

  it("reaches engine pacing/arrival-pause (pace.minStepGapMs)", () => {
    bindAutomationStudioServerSettings({ values: { "pace.minStepGapMs": 325 }, from: FROM_FILE });
    expect(automationStudioArrivalPauseMs({}, { id: "step.1", definitionId: "domain.act" }, 1)).toBe(325);
  });

  it("reaches llm/harness/run (deadlines.llmCallMs)", async () => {
    bindAutomationStudioServerSettings({ values: { "deadlines.llmCallMs": 14_500 }, from: FROM_FILE });
    const seen: number[] = [];
    const provider: AutomationStudioLlmProvider = {
      metadata: { provider: "mock", model: "mock-model" },
      runTask: async (request: AutomationStudioLlmTaskRequest) => {
        seen.push(request.timeoutMs);
        return { response: { kind: "diagnosis", summary: "ok", diagnosis: { answersRequest: "unknown", observed: "ok", defects: [] } }, usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2, estimatedCostUsd: 0 } };
      }
    };
    await runAutomationStudioLlmHarness({ taskKind: "loop_verification", projectId: "p", flowId: "f", instructions: [], provider, timeoutMs: 25_000 });
    expect(seen).toEqual([14_500]);
  });

  it("reaches llm/role-routing resolution (models.explore) and starting-model (model)", async () => {
    bindAutomationStudioServerSettings({ values: { model: "deepseek-v4-pro" }, from: FROM_FILE });
    expect(automationStudioLlmStartingModelId("anthropic")).toBe("deepseek-v4-pro");
    bindAutomationStudioServerSettings({ values: { "models.explore": "claude-sonnet-5-5" }, from: FROM_FILE });
    const asked: string[] = [];
    await automationStudioLlmRoleRoutedResolution(async (request) => {
      asked.push(request.modelId ?? "");
      return undefined;
    }, { projectId: "p", flowId: "f", modelId: "claude-haiku-5-5" });
    expect(asked).toEqual(["claude-sonnet-5-5"]);
  });

  it("reaches models/catalog/default-model (model) at call time", () => {
    bindAutomationStudioServerSettings({ values: { model: "claude-sonnet-5-5" }, from: FROM_FILE });
    expect(automationStudioLlmNamedDefaultModel()).toBe("claude-sonnet-5-5");
    expect(resolveAutomationStudioLlmDefaultModel()).toBe("claude-sonnet-5-5");
    expect(automationStudioLlmProviderDefaultModel("anthropic")).toBe("claude-sonnet-5-5");
    expect(automationStudioLlmProviderDefaultModel("deepseek")).toBe("deepseek-flash");
  });

  it("reaches answer-first/attempt-purse and flows/authoring/model/run-cost-ceiling (budgetUsd, budgetCeilingUsd)", () => {
    bindAutomationStudioServerSettings({ values: { budgetUsd: 1.25, budgetCeilingUsd: 0.18 }, from: FROM_FILE });
    expect(resolveAutomationStudioLlmTestRunCostCeilingUsd()).toBe(0.18);
    expect(resolveAutomationStudioLlmRunCostCeilingUsd()).toBe(0.18);
    expect(automationStudioAnswerFirstBudgetUsd()).toBe(0.18);
    bindAutomationStudioServerSettings({ values: { budgetUsd: 1.25 }, from: FROM_FILE });
    expect(resolveAutomationStudioLlmTestRunCostCeilingUsd()).toBeUndefined();
    expect(resolveAutomationStudioLlmRunCostCeilingUsd()).toBe(1.25);
    expect(automationStudioAnswerFirstBudgetUsd()).toBe(1.25);
    const flowScoped = runWithAutomationStudioRunSettings({ budgetCeilingUsd: { value: 0.11, setBy: "project", from: "flow:f1" } }, () => automationStudioAnswerFirstExplicitLimitUsd({}));
    expect(flowScoped).toBe(0.11);
  });

  it("reaches answer-first/keep-going/backoff (deadlines.modelSilence.baseMs, capMs)", () => {
    bindAutomationStudioServerSettings({ values: { "deadlines.modelSilence.baseMs": 2_000, "deadlines.modelSilence.capMs": 6_000 }, from: FROM_FILE });
    expect([0, 1, 2, 3].map((count) => automationStudioAnswerFirstBackoff(count).waitMs)).toEqual([2_000, 4_000, 6_000, 6_000]);
  });

  it("reaches result-verification/flow-less/judge (deadlines.llmCallMs, deadlines.judgeMs)", async () => {
    bindAutomationStudioServerSettings({ values: { "deadlines.llmCallMs": 11_000, "deadlines.judgeMs": 50 }, from: FROM_FILE });
    const timeouts: number[] = [];
    const provider: AutomationStudioLlmProvider = {
      metadata: { provider: "mock", model: "mock-model" },
      estimateCostUsd: () => 0.001,
      runTask: (request: AutomationStudioLlmTaskRequest) => {
        timeouts.push(request.timeoutMs);
        return new Promise(() => {});
      }
    };
    const summary = { instructions: "List items.", acts: [], witnesses: [] } as unknown as AutomationStudioFlowLessSummary;
    const judged = await automationStudioFlowLessJudge({ summary, provider, run: runAutomationStudioLlmHarness, projectId: "p", flowId: "f", deniedEvidenceKeys: [] });
    expect(judged.verdict).toBe("not_judged");
    expect(timeouts).toEqual([11_000]);
  });

  it("reaches answer-first/task-model/resolve (model)", async () => {
    bindAutomationStudioServerSettings({ values: { model: "deepseek-v4-pro" }, from: FROM_FILE });
    const asked: string[] = [];
    const stores = { paths: new AutomationStudioProjectPaths(undefined), projects: { ensureProjectStructure: async () => undefined } };
    await automationStudioAnswerFirstModelResolution({
      authoringMode: "answer-first",
      owner: {},
      stores,
      request: { projectId: "p", flowId: "f" },
      resolver: async (request) => {
        asked.push(request.modelId ?? "");
        return { provider: { metadata: { provider: "mock", model: request.modelId! }, runTask: async () => ({}) } };
      },
      instructionText: "Check status."
    });
    expect(asked).toEqual(["deepseek-v4-pro"]);
  });

  it("reaches person-humanness, flow-humanness, and cost-limit-choice (startingHumanness, humanness, budgetUsd)", async () => {
    bindAutomationStudioServerSettings({ values: { startingHumanness: 42, budgetUsd: 1.0 }, from: FROM_FILE });
    expect(await AutomationStudioPersonHumanness.startingFor({}, undefined, "person.one")).toBe(42);
    const flowHumanness = runWithAutomationStudioRunSettings({ humanness: { value: 65, setBy: "project", from: "flow:f1" } }, () => automationStudioFlowHumanness({}));
    expect(flowHumanness).toBe(65);
    const unchanged = withAutomationStudioCostLimitChoice({ adaptationPolicySettings: { maxEstimatedCostUsdPerRun: 1.0 } }, undefined, { adaptationPolicySettings: { maxEstimatedCostUsdPerRun: 1.0 } });
    expect((unchanged.adaptationPolicySettings as Record<string, unknown>).maxEstimatedCostUsdPerRunChosen).toBeUndefined();
    const changed = withAutomationStudioCostLimitChoice({ adaptationPolicySettings: { maxEstimatedCostUsdPerRun: 0.5 } }, undefined, { adaptationPolicySettings: { maxEstimatedCostUsdPerRun: 0.5 } });
    expect((changed.adaptationPolicySettings as Record<string, unknown>).maxEstimatedCostUsdPerRunChosen).toBe(true);
  });

  it("reaches flow-bootstrap-commands/creation-purse (budgetCeilingUsd)", async () => {
    bindAutomationStudioServerSettings({ values: { budgetCeilingUsd: 0.15 }, from: FROM_FILE });
    const withFlowPurseCalls: number[] = [];
    const creation = await automationStudioFlowBootstrapCreationPurse({
      store: {
        get: async () => undefined,
        save: async (record) => record,
        delete: async () => undefined,
        add: async () => undefined,
        spentNowUsd: () => 0,
        withFlowPurse: async (_projectId, _flowId, ceilingUsd, body) => {
          withFlowPurseCalls.push(ceilingUsd);
          return await body();
        }
      },
      projectId: "p",
      flowId: "f",
      repair: false,
      ceilingUsd: 0.15
    });
    await creation.run(async () => undefined);
    expect(withFlowPurseCalls).toEqual([0.15]);
  });

  it("reaches prompt/tool text overrides and judgeCriteria from the file layer", () => {
    bindAutomationStudioServerSettings({
      values: {
        prompts: { "core.efficiency": { mode: "append", text: "File note." } },
        tools: { "core.run_flow": { mode: "replace", text: "Run via file." } },
        judgeCriteria: ["Must match file criterion."]
      },
      from: FROM_FILE
    });
    expect(automationStudioOverriddenText("prompt", "core.efficiency", "Base.")).toBe("Base.\n\nFile note.");
    expect(automationStudioOverriddenText("tool", "core.run_flow", "Default.")).toBe("Run via file.");
    expect(automationStudioJudgeCriteriaText()).toContain("- Must match file criterion.");
  });
});
