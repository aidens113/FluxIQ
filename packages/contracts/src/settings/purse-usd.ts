// The purse a run gets from its resolved settings: `budgetUsd`, held lower by `budgetCeilingUsd`.
// This is `automationStudioAnswerFirstBudgetUsd` (`attempt-purse/budget-usd.ts`) over the registry:
// the caller's budget (or the one default, `FLUXNODE_DEFAULT_BUDGET_USD`) is the only thing that can raise the purse, and the
// server's test ceiling and a Flow's chosen limit, both ceilings, only hold it lower.

import { FLUXNODE_DEFAULT_BUDGET_USD } from "./registry/option-values/index.ts";
import type { ResolvedSettings } from "./resolved.ts";

/** `min(budgetUsd, budgetCeilingUsd)`, in dollars; `budgetUsd` alone when no ceiling is set. */
export function settingsPurseUsd(resolved: ResolvedSettings): number {
  const budget = resolved["budgetUsd"]?.value;
  const ceiling = resolved["budgetCeilingUsd"]?.value;
  const base = typeof budget === "number" ? budget : FLUXNODE_DEFAULT_BUDGET_USD;
  return typeof ceiling === "number" ? Math.min(base, ceiling) : base;
}
