// The dollars one attempt's purse opens at: `automationStudioAnswerFirstBudgetUsd`, the run's one
// purse (its budget, held lower only by a Flow's chosen limit and the Lab's test ceiling). The model
// setup that serves the run names no money (t1146: its $0.25 total was taken here as a second ceiling,
// and cut every run there whatever its budget).
//
// **A carry-on's purse is what was left and what the person added** (`../carry-on/`), read here
// because this is the moment before the purse opens. A person's press is explicit, so the default
// and a Flow's own limit do not hold it down; a Lab's ceiling still does.
//
// **A caller's own budget** (`callerUsd`, `AutomationStudioAnswerFirstCallerOptions.budgetUsd`)
// takes the default's place, so it may raise the purse past the default.

import { resolveAutomationStudioLlmTestRunCostCeilingUsd } from "../../../../../flows/authoring/model/index.ts";
import { automationStudioAnswerFirstBudgetUsd } from "../../../../../runtime/answer-first/attempt-purse/index.ts";
import { automationStudioAnswerFirstCarryOnScope } from "../carry-on/index.ts";

export function automationStudioAnswerFirstCeilingUsd(input: { flowSetting?: number | undefined; callerUsd?: number | undefined }): number {
  const hold = automationStudioAnswerFirstCarryOnScope.getStore();
  const carried = hold && !hold.opened ? Math.min(hold.askedUsd, resolveAutomationStudioLlmTestRunCostCeilingUsd() ?? hold.askedUsd) : undefined;
  return carried ?? automationStudioAnswerFirstBudgetUsd({ flowSetting: input.flowSetting, callerUsd: input.callerUsd });
}
