// The run-level lifecycle recovery budget (state-aware recovery plan, C7).
//
// This module owns the budget's shape and how it is read from a run's
// recovery settings; the spending is `./budget-ledger.ts`. Handler body steps
// count against a `maxSteps` the run's caller stated; without one a body has
// its own steps without progress, as any frame has (`../progress/`).
//
// **No default counts (t1131).** A run without a stated allowance has none: it
// once took 2 routes, 2 alternatives and 3 handler runs per incident and 12 per
// run by default, and a recovery past them ended the run. Recovery now ends by
// its result, the purse, a person's Stop or loop detection. What keeps a handler
// from looping is the run's own progress: the same handler runs once per
// occurrence (`./budget-ledger.ts`), and going back to one checkpoint over and
// over with nothing done in between is refused by the run's state-route
// tolerance (`../step-loop/lifecycle/route-guard.ts`), which fails the step for
// the Flow's repair (user, 2026-10-02: "if it keeps looping back to the same
// step and not progressing ENOUGH TIMES, it should count as failed"). A caller that states an
// allowance (a part run's written routes, a trial's) keeps it.

import type { AutomationStudioRecoveryBudget } from "../index.ts";

/** One run's allowances, counted across every frame of it; an absent one is no allowance at all (header). */
export type AutomationStudioLifecycleBudget = {
  maxHandlerRunsPerIncident?: number;
  maxHandlerRunsPerRun?: number;
  /** Routes to a checkpoint per run: the existing `maxReroutesPerRun`. */
  maxRoutesPerRun?: number;
  /** Known alternatives per incident: the existing `maxRecoveryAttemptsPerSubflow`. */
  maxAlternativesPerIncident?: number;
};

/** The run's recovery settings, with the two handler allowances a Flow may also set. */
export type AutomationStudioLifecycleBudgetSettings = AutomationStudioRecoveryBudget & {
  maxHandlerRunsPerIncident?: number;
  maxHandlerRunsPerRun?: number;
};

/**
 * The budget a run spends from: each allowance the settings state as a
 * finite, non-negative number (floored); one they do not state is absent, and
 * spends without limit (header). Nothing here touches a node's attempt
 * allowance, so no setting reaches below the four-attempt floor
 * (`../retry-policy.ts`).
 */
export function automationStudioLifecycleBudget(settings?: AutomationStudioLifecycleBudgetSettings): AutomationStudioLifecycleBudget {
  const stated = (value: number | undefined) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : undefined);
  const budget: AutomationStudioLifecycleBudget = {};
  const perIncident = stated(settings?.maxHandlerRunsPerIncident);
  const perRun = stated(settings?.maxHandlerRunsPerRun);
  const routes = stated(settings?.maxReroutesPerRun);
  const alternatives = stated(settings?.maxRecoveryAttemptsPerSubflow);
  if (perIncident !== undefined) budget.maxHandlerRunsPerIncident = perIncident;
  if (perRun !== undefined) budget.maxHandlerRunsPerRun = perRun;
  if (routes !== undefined) budget.maxRoutesPerRun = routes;
  if (alternatives !== undefined) budget.maxAlternativesPerIncident = alternatives;
  return budget;
}
