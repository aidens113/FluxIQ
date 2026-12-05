/**
 * The key, inside a Flow's stored `adaptationPolicySettings`, that records a person chose the
 * Flow's `maxEstimatedCostUsdPerRun`. A new Flow stores the default budget there for the panel to
 * show, so the value alone cannot say whether it was chosen; this marker can. Written where a
 * person's settings write comes in (`framework/automation-service/service/flow-settings/cost-limit-choice.ts`).
 */
export const AUTOMATION_STUDIO_COST_LIMIT_CHOSEN_KEY = "maxEstimatedCostUsdPerRunChosen";
