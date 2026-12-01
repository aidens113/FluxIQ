import type { Environment, EnvironmentActionCall } from "@fluxiq/contracts/environment-nodes";
import { automationStudioConsequencesInOrder, type AutomationStudioActionConsequence } from "../../../runtime/action-permission-requests/index.ts";
import { environmentActConsequences } from "./act-consequences.ts";
import { environmentLastingActs } from "./lasting-acts.ts";

/**
 * What one call would lastingly do, as the permission gate is asked it and the
 * Flow's step keeps it: what the environment says of the call (the action's
 * `lasting` and `lastingAct`), together with whatever the model declared on its
 * `core.run_node` call. The environment's word is never dropped for the
 * model's, and the model's is never dropped either, so a step is never asked
 * for less than either said.
 */
export function environmentCallConsequences(environment: Environment, call: EnvironmentActionCall, declared: readonly AutomationStudioActionConsequence[]): AutomationStudioActionConsequence[] {
  return automationStudioConsequencesInOrder([...new Set([...environmentActConsequences(environmentLastingActs(environment, call)), ...declared])]);
}
