// The ceiling on a run's purse, read from the settings registry (`budgetCeilingUsd`, from the
// server/file layer, panel, client, FluxNode or run). It is one of the things that may hold a run's
// purse below its budget (`min(budgetUsd, budgetCeilingUsd)`); it never raises a purse. With no
// `budgetCeilingUsd` set, the run's budget (`budgetUsd`, defaulting to `FLUXNODE_DEFAULT_BUDGET_USD`,
// $0.25 per task) stands.

import { FLUXNODE_DEFAULT_BUDGET_USD } from "@fluxiq/contracts/fluxnode";
import { automationStudioSetting } from "../../../../runtime/run-settings/read-only/index.ts";

export const AUTOMATION_STUDIO_LLM_RUN_COST_CEILING_MAX_USD = 10;

/**
 * The configured cost ceiling (`budgetCeilingUsd`) from the current run's settings frame or the
 * bound server layer outside a run, or `undefined` when unset.
 */
export function resolveAutomationStudioLlmTestRunCostCeilingUsd(): number | undefined {
  const value = automationStudioSetting<number>("budgetCeilingUsd");
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new Error(`Setting "budgetCeilingUsd" must be a non-negative number of US dollars; received ${JSON.stringify(value)}.`);
  }
  return value;
}

/**
 * The configured run cost ceiling (`budgetCeilingUsd`), or when unset the configured `budgetUsd`
 * (defaulting to `FLUXNODE_DEFAULT_BUDGET_USD`, $0.25 per task).
 */
export function resolveAutomationStudioLlmRunCostCeilingUsd(): number {
  const ceiling = resolveAutomationStudioLlmTestRunCostCeilingUsd();
  if (ceiling !== undefined) return ceiling;
  const budget = automationStudioSetting<number>("budgetUsd");
  return typeof budget === "number" && Number.isFinite(budget) && budget >= 0 ? budget : FLUXNODE_DEFAULT_BUDGET_USD;
}
