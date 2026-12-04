import { environmentNodeParamSites, environmentParamsWith, type Environment } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../../core/index.ts";
import { environmentParametersWithoutRecordOutput } from "../../data/index.ts";
import { environmentRowNodeRecord, environmentSavedNode } from "../../targets/index.ts";
import { environmentDeclarationRefusal } from "./declaration-refusal.ts";
import type { EnvironmentCallRefusal } from "./refusal.ts";

/** What stands in for a target while its call's other parameters are read: the id a live call would name it by. */
const TARGET = "n1";

/**
 * Whether a saved step's parameters, with everything a row or a run fills in
 * already there, are ones a live call could be made with: the action's own
 * schema, and what the call must declare. Nothing means they are.
 *
 * A saved step holds a target as its identity record, or as its row's own node,
 * where a live call names an id, so each is read as the id it stands for; which
 * node it is, and whether it may be acted on, is asked where targets are found.
 * A parameter the action does not have is refused too: a live call drops it, and
 * a saved step's is sent as it stands. Core's own record output is no parameter
 * of the action's.
 *
 * `step` is what the step declares it would lastingly do, where the caller knows
 * it. The message names parameters and what is wrong with each, never a value.
 */
export function environmentSavedCallRefusal(environment: Environment, actionName: string, parameters: JsonObject, step?: { declared: unknown }): EnvironmentCallRefusal | undefined {
  const name = `${environment.id}.${actionName}`;
  const action = Object.hasOwn(environment.actions, actionName) ? environment.actions[actionName] : undefined;
  if (action === undefined) return { code: "environment.unknown_action", message: `${name} is not an action of ${environment.id}. Nothing was done.` };
  const given = environmentParametersWithoutRecordOutput(action, parameters);
  const targets = environmentNodeParamSites(action, given).filter(({ value, above }) => above !== true && (environmentSavedNode(value) ?? environmentRowNodeRecord(value)) !== undefined);
  const parsed = action.params.safeParse(environmentParamsWith(given, Object.fromEntries(targets.map(({ path }) => [path, TARGET]))));
  const issues = Object.keys(given).filter((key) => !Object.hasOwn(action.params.shape, key)).map((key) => `${key}: not a parameter`);
  if (!parsed.success) issues.push(...parsed.error.issues.map((issue) => `${issue.path.join(".") || "params"}: ${issue.code}`));
  if (issues.length > 0) return { code: "environment.invalid_params", message: `The parameters do not fit ${name}: ${issues.join("; ")}. Nothing was done.` };
  // With no word of what the step declares, only what the flag itself is can be told.
  return environmentDeclarationRefusal(environment, actionName, given, step === undefined ? [] : step.declared);
}
