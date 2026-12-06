// The Flow limit an attempt's purse honours, or nothing: only the limit a person chose.

import { automationStudioSettingEntry } from "../../run-settings/index.ts";
import { AUTOMATION_STUDIO_COST_LIMIT_CHOSEN_KEY } from "./cost-limit-chosen-key.ts";

/**
 * A Flow's `maxEstimatedCostUsdPerRun` when a person marked it chosen
 * (`framework/automation-service/service/flow-settings/cost-limit-choice.ts`), or a Flow-scoped
 * `budgetCeilingUsd` from the current run's settings frame. A stored value with no marker is what a
 * new Flow shows until someone sets one, and holds nothing: `undefined`.
 */
export function automationStudioAnswerFirstExplicitLimitUsd(flowSettings: Readonly<Record<string, unknown>> | undefined): number | undefined {
  const policy = flowSettings?.adaptationPolicySettings;
  if (policy && typeof policy === "object" && !Array.isArray(policy)) {
    const settings = policy as Record<string, unknown>;
    const value = settings.maxEstimatedCostUsdPerRun;
    if (typeof value === "number" && Number.isFinite(value) && value >= 0 && settings[AUTOMATION_STUDIO_COST_LIMIT_CHOSEN_KEY] === true) {
      return value;
    }
  }
  const entry = automationStudioSettingEntry("budgetCeilingUsd");
  if (entry !== undefined && entry.setBy === "project" && entry.from?.startsWith("flow:") && typeof entry.value === "number" && Number.isFinite(entry.value) && entry.value >= 0) {
    return entry.value;
  }
  return undefined;
}
