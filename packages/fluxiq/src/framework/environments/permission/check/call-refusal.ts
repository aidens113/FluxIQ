import type { Environment, EnvironmentActionCall, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { screenedEnvironmentViewText } from "../../../../runtime/environment-nodes/index.ts";
import { environmentClientHeldValues, screenEnvironmentClientAnswer } from "../../client-text/index.ts";
import { EnvironmentInvalidLastingActError } from "../invalid-lasting-act-error.ts";
import { environmentLastingActs } from "../lasting-acts.ts";
import type { EnvironmentCallRefusal } from "./refusal.ts";

/**
 * Whether a call whose targets are found may go on to permission and the
 * client: a live call, a step run again and one written ask here, with the view
 * its targets were found in. Nothing means it may.
 *
 * - An action offered on every node (`offeredOn`) only observes, so one the
 *   environment says would lastingly act (`lastingAct`) is refused.
 * - The environment's own `check` is asked. Its words reach the model screened
 *   against that view (`screenEnvironmentClientAnswer`), so they never carry a
 *   value the model is not shown. A check that throws, or answers neither true
 *   nor words, refuses the call: it is never taken for a yes.
 */
export function environmentCallRefusal(context: { environment: Environment }, call: EnvironmentActionCall, view: EnvironmentView): EnvironmentCallRefusal | undefined {
  const { environment } = context;
  const name = `${environment.id}.${call.action}`;
  if (environment.actions[call.action]?.offeredOn === "shown" && mayLast(environment, call)) {
    return { code: "environment.action_not_offered", message: `${name} only observes, and would lastingly act here. Nothing was done.` };
  }
  if (environment.check === undefined) return undefined;
  let answer: unknown;
  try {
    answer = environment.check(call, view);
  } catch {
    answer = undefined;
  }
  if (answer === true) return undefined;
  const code = "environment.call_refused";
  if (typeof answer !== "string" || answer.trim() === "") return { code, message: `${environment.title} could not say ${name} may run on this ${environment.words.view}. Nothing was done.` };
  const { message } = screenEnvironmentClientAnswer({ message: answer.trim() }, environmentClientHeldValues(environment, [view]), code);
  return { code, message: screenedEnvironmentViewText(message) };
}

function mayLast(environment: Environment, call: EnvironmentActionCall): boolean {
  try {
    return environmentLastingActs(environment, call).length > 0;
  } catch (error) {
    if (error instanceof EnvironmentInvalidLastingActError) return true;
    throw error;
  }
}
