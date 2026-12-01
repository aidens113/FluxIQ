// The offline engine makes no model call (t1114, I-7), and this proves it on every run rather than
// trusting that nothing inside does.
//
// The engine runs under a purse of its own, opened at the purse's own rounding margin above
// nothing (`AUTOMATION_STUDIO_LLM_BUILD_PURSE_EPSILON_USD`). A call's harness holds every model call
// against the purse it runs under (`runtime/agents/budget/run.ts`), at the provider's price, so any
// priced call made inside is refused before it is sent, and the purse keeps the refusal. The trial
// runner's check that its judge could be paid (`../../candidate-trial/judging-fits.ts`) holds
// calls this purse has no price for, which hold nothing and so fit: the engine's judge is never a
// model (`./world.ts`), so there is nothing to pay. Not the attempt's purse, which would refuse that
// check once the attempt's money is low and so stop the engine for no reason of its own.
//
// Afterwards the purse is read: a call spent, held or refused (an unpriced call is let through and
// spent, so it is read here too) is a defect in Core, thrown as one, never a result.

import { AUTOMATION_STUDIO_LLM_BUILD_PURSE_EPSILON_USD } from "../../../../../runtime/agents/budget/index.ts";
import { AutomationStudioLlmBuildPurse, automationStudioLlmBuildPurseScope } from "../../../../../runtime/llm/build-purse/index.ts";
import { AutomationStudioAnswerFirstOfflineModelCall } from "./model-call.ts";

/** Runs `work` under a purse that pays for nothing and answers it with the number of model calls it made, which is zero or it throws (header). */
export async function automationStudioAnswerFirstOfflineZeroCalls<T>(work: () => Promise<T>): Promise<{ value: T; providerCalls: 0 }> {
  const purse = new AutomationStudioLlmBuildPurse({ ceilingUsd: 2 * AUTOMATION_STUDIO_LLM_BUILD_PURSE_EPSILON_USD });
  const value = await automationStudioLlmBuildPurseScope(purse, work);
  const charged = purse.chargedReceipt();
  const calls = charged.calls + charged.pendingCalls;
  if (calls > 0 || purse.refusal !== undefined) throw new AutomationStudioAnswerFirstOfflineModelCall(Math.max(1, calls));
  return { value, providerCalls: 0 };
}
