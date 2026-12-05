/**
 * The budget a task's run gets when nothing says otherwise, in dollars: $0.25 per task (user,
 * 2026-12-04, "THE NEW LIMIT IS $0.25 per task"). The one default every purse starts from; a
 * FluxNode or run that sets its own `budgetUsd` gets that instead, more or less.
 */
export const FLUXNODE_DEFAULT_BUDGET_USD = 0.25;
