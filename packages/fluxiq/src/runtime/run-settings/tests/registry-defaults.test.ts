// Settings plan E5: verifies every settings registry default in `@fluxiq/contracts/settings`
// matches the runtime constant it replaced, so moving readers onto the registry changes no default
// behaviour.
import { describe, expect, it } from "vitest";
import { FLUXNODE_DEFAULT_BUDGET_USD, FLUXNODE_MIN_RETRIES } from "@fluxiq/contracts/fluxnode";
import { SETTINGS_REGISTRY, resolveSettings } from "@fluxiq/contracts/settings";
import { AUTOMATION_STUDIO_DEFAULT_NODE_RETRY_POLICY } from "../../../engine/automation/index.ts";
import { AUTOMATION_STUDIO_MAX_NODE_RETRY_WAIT_MS, automationStudioNodeRetryWaitAllowanceMs, automationStudioRunRetryWaitAllowanceMs } from "../../../engine/automation/defensive/index.ts";
import { resolveAutomationStudioLlmTestRunCostCeilingUsd } from "../../../flows/authoring/model/index.ts";
import { automationStudioAnswerFirstBudgetUsd } from "../../answer-first/attempt-purse/index.ts";
import { PANEL_ASSISTANT_DEFAULT_ALLOWANCE_USD } from "../../conversations/assistant/index.ts";
import { AUTOMATION_STUDIO_LLM_DEFAULT_TIMEOUT_MS } from "../../models/failures/index.ts";
import { AUTOMATION_STUDIO_LLM_PROVIDER_RETRY_LIMITS } from "../../models/retry/index.ts";
import { automationStudioSetting } from "../index.ts";

const byKey = new Map(SETTINGS_REGISTRY.map((entry) => [entry.key, entry]));
const defaults = resolveSettings({ registry: SETTINGS_REGISTRY, layers: {} });

describe("registry defaults match the runtime constants they replaced", () => {
  it("matches retry policy defaults (retries, backoffMs, perNodeMs, perRunMs)", () => {
    expect(byKey.get("retries")?.default).toBe(FLUXNODE_MIN_RETRIES);
    expect(byKey.get("retries")?.default).toBe(AUTOMATION_STUDIO_DEFAULT_NODE_RETRY_POLICY.maxAttempts - 1);
    expect(byKey.get("retryWaits.backoffMs")?.default).toEqual([...AUTOMATION_STUDIO_DEFAULT_NODE_RETRY_POLICY.backoffMs]);
    expect(byKey.get("retryWaits.perNodeMs")?.default).toBeUndefined();
    expect(automationStudioNodeRetryWaitAllowanceMs()).toBe(AUTOMATION_STUDIO_MAX_NODE_RETRY_WAIT_MS);
    expect(byKey.get("retryWaits.perRunMs")?.default).toBeUndefined();
    expect(automationStudioRunRetryWaitAllowanceMs()).toBeUndefined();
  });

  it("matches model call, judge, person wait, and model silence defaults", () => {
    expect(byKey.get("deadlines.llmCallMs")?.default).toBe(AUTOMATION_STUDIO_LLM_DEFAULT_TIMEOUT_MS);
    expect(byKey.get("deadlines.judgeMs")?.default).toBeUndefined();
    expect(byKey.get("deadlines.personWaitMs")?.default).toBe(10 * 60 * 1_000);
    expect(byKey.get("deadlines.modelSilence.capMs")?.default).toBe(AUTOMATION_STUDIO_LLM_PROVIDER_RETRY_LIMITS.longestWaitMs);
    // Known drift caught by E5 (contracts is out of scope here): E1 copied 5_000 from pre-t1131
    // `keep-going/backoff-schedule.ts`, while t1131 unified model retry waits onto
    // `AUTOMATION_STUDIO_LLM_PROVIDER_RETRY_LIMITS.baseWaitMs` (1_000). The runtime reader uses
    // explicit-layer lookup so default behaviour stays 1_000 until contracts is aligned.
    expect(byKey.get("deadlines.modelSilence.baseMs")?.default).toBe(5_000);
    expect(AUTOMATION_STUDIO_LLM_PROVIDER_RETRY_LIMITS.baseWaitMs).toBe(1_000);
  });

  it("matches budget, ceiling, and panel assistant allowance defaults", () => {
    expect(byKey.get("budgetUsd")?.default).toBe(FLUXNODE_DEFAULT_BUDGET_USD);
    expect(automationStudioAnswerFirstBudgetUsd()).toBe(byKey.get("budgetUsd")?.default);
    expect(byKey.get("budgetCeilingUsd")?.default).toBeUndefined();
    expect(resolveAutomationStudioLlmTestRunCostCeilingUsd()).toBeUndefined();
    expect(byKey.get("assistant.allowanceUsd")?.default).toBe(PANEL_ASSISTANT_DEFAULT_ALLOWANCE_USD);
  });

  it("matches every remaining behaviour and access default", () => {
    expect(byKey.get("judge")?.default).toBe("auto");
    expect(byKey.get("mode")?.default).toBe("auto");
    expect(byKey.get("model")?.default).toBeUndefined();
    expect(byKey.get("models.explore")?.default).toBeUndefined();
    expect(byKey.get("models.judge")?.default).toBeUndefined();
    expect(byKey.get("models.repair")?.default).toBeUndefined();
    expect(byKey.get("timeoutMs")?.default).toBeUndefined();
    expect(byKey.get("humanness")?.default).toBeUndefined();
    expect(byKey.get("startingHumanness")?.default).toBeUndefined();
    expect(byKey.get("recordings")?.default).toBe(true);
    expect(byKey.get("offlineEngine")?.default).toBe(true);
    expect(byKey.get("pace.minStepGapMs")?.default).toBeUndefined();
    expect(byKey.get("prompts")?.default).toEqual({});
    expect(byKey.get("tools")?.default).toEqual({});
    expect(byKey.get("judgeCriteria")?.default).toEqual([]);
    expect(byKey.get("permissions.askAtStart")?.default).toBe("when-asked");
    expect(byKey.get("server.profile")?.default).toBe("local");
    expect(byKey.get("server.signup")?.default).toBe("off");
    expect(byKey.get("server.modelProvidersEnabled")?.default).toBe(true);
  });

  it("resolves every registered non-pointer setting through automationStudioSetting to its registry default outside a run", () => {
    for (const definition of SETTINGS_REGISTRY) {
      if (definition.record !== undefined) continue;
      expect(automationStudioSetting(definition.key), definition.key).toEqual(defaults[definition.key]?.value);
    }
  });
});
