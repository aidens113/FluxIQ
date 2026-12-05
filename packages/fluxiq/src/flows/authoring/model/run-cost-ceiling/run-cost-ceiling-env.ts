// The Lab's test ceiling on a run's purse, read from the environment only when the host marks this
// runtime as a test (`FLUXIQ_LLM_RUN_COST_CEILING_SCOPE=test`). It is one of the two things that may
// hold a run's purse below its budget (the settings plan's `budgetCeilingUsd`: a Flow's chosen limit
// and this); it never raises one. An ordinary runtime has no environment ceiling at all: its purse is
// its budget (`FLUXNODE_DEFAULT_BUDGET_USD`, $0.25 per task, unless the run sets its own).

import { FLUXNODE_DEFAULT_BUDGET_USD } from "@fluxiq/contracts/fluxnode";

export const AUTOMATION_STUDIO_LLM_RUN_COST_CEILING_ENV = "FLUXIQ_LLM_RUN_COST_CEILING_USD";
export const AUTOMATION_STUDIO_LLM_RUN_COST_CEILING_SCOPE_ENV = "FLUXIQ_LLM_RUN_COST_CEILING_SCOPE";
export const AUTOMATION_STUDIO_LLM_RUN_COST_CEILING_MAX_USD = 10;

type Environment = Readonly<Record<string, string | undefined>>;

function processEnvironment(): Environment {
  return (globalThis as { process?: { env?: Environment } }).process?.env ?? {};
}

/**
 * An environment ceiling exists only when the host explicitly marks this runtime as test and sets a value.
 * Marked as test with no value there is no test ceiling: the run's budget (the one default, $0.25 per task) applies.
 */
export function resolveAutomationStudioLlmTestRunCostCeilingUsd(env: Environment = processEnvironment()): number | undefined {
  if (env[AUTOMATION_STUDIO_LLM_RUN_COST_CEILING_SCOPE_ENV] !== "test") return undefined;
  const raw = env[AUTOMATION_STUDIO_LLM_RUN_COST_CEILING_ENV];
  if (raw === undefined || raw.trim() === "") return undefined;
  const text = raw.trim();
  const value = /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text) ? Number(text) : Number.NaN;
  if (!Number.isFinite(value) || value <= 0 || value > AUTOMATION_STUDIO_LLM_RUN_COST_CEILING_MAX_USD) {
    throw new Error(`${AUTOMATION_STUDIO_LLM_RUN_COST_CEILING_ENV} must be a positive number of US dollars no larger than ${AUTOMATION_STUDIO_LLM_RUN_COST_CEILING_MAX_USD}, such as 0.10. Unset it to use the run's own budget.`);
  }
  return value;
}

/**
 * The Lab's reading of a run's purse when it sets no budget (`fluxiq/automation`, read by the web
 * Lab with the test scope always set): the test ceiling, or outside a test the one default budget.
 * Core's own runs never read it; a run's purse is its budget, held lower only by the ceilings above.
 */
export function resolveAutomationStudioLlmRunCostCeilingUsd(env: Environment = processEnvironment()): number {
  return resolveAutomationStudioLlmTestRunCostCeilingUsd(env) ?? FLUXNODE_DEFAULT_BUDGET_USD;
}
