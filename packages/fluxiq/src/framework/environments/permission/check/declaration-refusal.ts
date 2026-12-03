import type { Environment } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentCallRefusal } from "./refusal.ts";

/**
 * The refusal of a call that must say what it would lastingly do and does not
 * (`EnvironmentAction.consequences`): asked of a call the model makes or
 * writes, of a step run again and of a step planned, before anybody is asked
 * and before anything is sent. `declared` is what was given: any list is an
 * answer, an empty one included, and nothing at all is not. A list that cannot
 * be read is refused where it is read.
 */
export function environmentDeclarationRefusal(environment: Environment, actionName: string, params: Readonly<Record<string, unknown>>, declared: unknown): EnvironmentCallRefusal | undefined {
  const rule = environment.actions[actionName]?.consequences;
  if (rule === undefined || (declared !== undefined && declared !== null)) return undefined;
  if (rule !== "declared" && !mayBeTrue(params[rule.declaredWhen])) return undefined;
  return {
    code: "environment.consequences_undeclared",
    message: `${environment.id}.${actionName} must say what it would lastingly do: give its consequences, as a list of Core's classes, or an empty list when it would leave nothing behind. Nothing was done.`
  };
}

/** Whether the flag is true, or holds a binding only a run fills in, which may be. */
function mayBeTrue(value: unknown): boolean {
  return value === true || (typeof value === "object" && value !== null);
}
