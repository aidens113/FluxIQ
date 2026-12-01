import { FLUXNODE_ACT_CLASSES } from "../../../fluxnode/spec/index.ts";
import { environmentActionInputSchema, type EnvironmentAction, type EnvironmentActions } from "../action/index.ts";
import { EnvironmentDefinitionError } from "../error/index.ts";
import { ENVIRONMENT_NAME } from "./name.ts";

/** Checks every action (name, description, params, returns, lasting) and returns a frozen copy. */
export function validateEnvironmentActions<A extends EnvironmentActions>(actions: A): Readonly<A> {
  const out: Record<string, EnvironmentAction> = {};
  for (const [name, action] of Object.entries(actions)) {
    if (!ENVIRONMENT_NAME.test(name)) {
      throw new EnvironmentDefinitionError("environment.invalid_action_name", `action name "${name}" must use lowercase letters, digits, "_" and "-".`);
    }
    if (typeof action !== "object" || action === null || typeof action.description !== "string" || action.description === "") {
      throw new EnvironmentDefinitionError("environment.invalid_action", `action ${name} needs a description.`);
    }
    if ((action.params as { _def?: { typeName?: string } } | undefined)?._def?.typeName !== "ZodObject") {
      throw new EnvironmentDefinitionError("environment.invalid_params", `action ${name} params must be a zod object.`);
    }
    if (action.returns !== undefined && action.returns !== "view" && action.returns !== "data") {
      throw new EnvironmentDefinitionError("environment.invalid_returns", `action ${name} returns ${String(action.returns)}; use "view" or "data".`);
    }
    if (action.lasting !== undefined && !(FLUXNODE_ACT_CLASSES as readonly string[]).includes(action.lasting)) {
      throw new EnvironmentDefinitionError("environment.invalid_lasting", `action ${name} lasting ${String(action.lasting)}; use one of ${FLUXNODE_ACT_CLASSES.join(", ")}.`);
    }
    environmentActionInputSchema(action);
    out[name] = Object.freeze({ ...action });
  }
  return Object.freeze(out) as Readonly<A>;
}
