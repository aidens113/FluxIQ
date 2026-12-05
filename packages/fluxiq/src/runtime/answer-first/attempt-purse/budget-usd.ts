// The dollars one attempt may spend: its budget, held lower only by the two ceilings the settings
// plan's `budgetCeilingUsd` names. This is a run's one purse; nothing else sets or caps it.
//
// **The budget** is the caller's own (`callerUsd`, a FluxNode's `budgetUsd`; fluxnode-plan N5), or
// the one default every task gets, `FLUXNODE_DEFAULT_BUDGET_USD` ($0.25 per task, the settings
// registry's; user, 2026-12-04). A caller's budget may be above the default or below it, and 0
// means nothing may be spent. One that is not a finite amount of at least 0 is no budget, and the
// default stands.
//
// **The ceilings** only hold it lower: the Lab's test ceiling (read only when
// FLUXIQ_LLM_RUN_COST_CEILING_SCOPE=test, as `resolveAutomationStudioLlmTestRunCostCeilingUsd`
// decides), and a Flow's limit that a person chose (`flowSetting`, which the caller passes as
// `automationStudioAnswerFirstExplicitLimitUsd(flowSettings)`). The model setup that serves the
// run (`runtime/llm/session-key-provider.ts`) names no money at all.

import { FLUXNODE_DEFAULT_BUDGET_USD } from "@fluxiq/contracts/fluxnode";
import { resolveAutomationStudioLlmTestRunCostCeilingUsd } from "../../../flows/authoring/model/index.ts";

export function automationStudioAnswerFirstBudgetUsd(input: { flowSetting?: number | undefined; callerUsd?: number | undefined; env?: Readonly<Record<string, string | undefined>> | undefined } = {}): number {
  const limits: number[] = [amount(input.callerUsd) ?? FLUXNODE_DEFAULT_BUDGET_USD];
  const lab = resolveAutomationStudioLlmTestRunCostCeilingUsd(input.env);
  if (lab !== undefined) limits.push(lab);
  const setting = amount(input.flowSetting);
  if (setting !== undefined) limits.push(setting);
  return Math.min(...limits);
}

function amount(value: number | undefined): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}
