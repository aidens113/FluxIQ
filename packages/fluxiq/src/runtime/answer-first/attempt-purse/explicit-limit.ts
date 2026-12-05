// The Flow limit an attempt's purse honours, or nothing: only the limit a person chose.

import { AUTOMATION_STUDIO_COST_LIMIT_CHOSEN_KEY } from "./cost-limit-chosen-key.ts";

/**
 * A Flow's `maxEstimatedCostUsdPerRun` when a person marked it chosen
 * (`framework/automation-service/service/flow-settings/cost-limit-choice.ts`). A stored value with no
 * marker is what a new Flow shows until someone sets one, or what a test runtime wrote at creation
 * (whose ceiling the purse reads from the environment anyway), and holds nothing: `undefined`.
 */
export function automationStudioAnswerFirstExplicitLimitUsd(flowSettings: Readonly<Record<string, unknown>> | undefined): number | undefined {
  const policy = flowSettings?.adaptationPolicySettings;
  if (!policy || typeof policy !== "object" || Array.isArray(policy)) return undefined;
  const settings = policy as Record<string, unknown>;
  const value = settings.maxEstimatedCostUsdPerRun;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return undefined;
  return settings[AUTOMATION_STUDIO_COST_LIMIT_CHOSEN_KEY] === true ? value : undefined;
}
