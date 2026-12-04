import type { Environment, EnvironmentActionCall, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { screenedEnvironmentViewText } from "../../../../runtime/environment-nodes/index.ts";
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
 * - The environment's own `check` is asked, of a call and a view that hold no
 *   secret, and its words reach the model as it says them. A check that throws, or answers neither true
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
  return { code, message: screenedEnvironmentViewText(answer.trim()) };
}

function mayLast(environment: Environment, call: EnvironmentActionCall): boolean {
  try {
    return environmentLastingActs(environment, call).length > 0;
  } catch (error) {
    if (error instanceof EnvironmentInvalidLastingActError) return true;
    throw error;
  }
}
