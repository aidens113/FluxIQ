import { environmentNodeParamSites, environmentParamsWith, type Environment } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../core/index.ts";
import { automationStudioFlowDraftHoldsBinding } from "../../../runtime/flow-authoring/draft/index.ts";
import { environmentSavedCallRefusal, type EnvironmentCallRefusal } from "../permission/index.ts";

/**
 * Why a saved step's call cannot be made whatever its targets come to, asked
 * before anybody is asked of it and before anything is sent, of a step run again
 * and of a saved Flow's step alike; nothing where it can.
 *
 * - A parameter that still holds a binding rather than a value, at any depth: the
 *   run was to supply it (a value recorded as withheld, typed into a secret
 *   target, is one) and did not. It is never sent as it stands.
 * - Parameters a live call could not be made with, or a declaration the action
 *   requires and the step does not make (`environmentSavedCallRefusal`). `step` is
 *   what the step declares, where the caller knows it; a recorded act says none.
 */
export function environmentUnfitCall(environment: Environment, actionName: string, parameters: JsonObject, step?: { declared: unknown }): EnvironmentCallRefusal | undefined {
  const action = environment.actions[actionName]!;
  // Every target is resolved by now, or refused; an identity record holds no binding.
  const values = environmentParamsWith(parameters, Object.fromEntries(environmentNodeParamSites(action, parameters).map(({ path }) => [path, undefined])));
  const unbound = Object.keys(values).find((name) => automationStudioFlowDraftHoldsBinding(values[name]));
  if (unbound !== undefined) return { code: "environment.parameter_unbound", message: `Parameter ${unbound} of ${environment.id}.${actionName} is bound to a value the run has not supplied. Nothing was done.` };
  return environmentSavedCallRefusal(environment, actionName, parameters, step);
}
