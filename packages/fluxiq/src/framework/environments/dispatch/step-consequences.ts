import type { Environment, EnvironmentActionCall } from "@fluxiq/contracts/environment-nodes";
import type { AutomationStudioActionConsequence } from "../../../runtime/action-permission-requests/index.ts";
import { environmentCallConsequences, EnvironmentInvalidLastingActError } from "../permission/index.ts";

/**
 * What a step would lastingly do, as a person is asked of it before it ever
 * runs. `rowTargets` says a row gives some of its targets only when the Flow
 * runs. There is then nothing for `lastingAct` to look at: what it answers
 * without them is added where it answers, and where it cannot, the class the
 * action always has and the classes the model declared stand alone. That is
 * never permission for more: the act itself is judged by the node found before
 * anything is sent, and refused for a class it was not asked for
 * (`./dispatcher.ts`).
 */
export function environmentStepConsequences(environment: Environment, call: EnvironmentActionCall, declared: readonly AutomationStudioActionConsequence[], rowTargets: boolean): AutomationStudioActionConsequence[] {
  try {
    return environmentCallConsequences(environment, call, declared);
  } catch (error) {
    if (!rowTargets || !(error instanceof EnvironmentInvalidLastingActError)) throw error;
    return environmentCallConsequences({ ...environment, lastingAct: () => undefined }, call, declared);
  }
}
