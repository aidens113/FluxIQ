import type { Environment } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentCallRefusal } from "./refusal.ts";

/**
 * The refusal of a call that must say what it would lastingly do and does not
 * (`EnvironmentAction.consequences`): asked of a call the model makes or
 * writes, of a step run again and of a step planned, before anybody is asked
 * and before anything is sent. `declared` is what was given: any list is an
 * answer, an empty one included, and nothing at all is not. A list that cannot
 * be read is refused where it is read.
 *
 * The flag that decides it (`declaredWhen`) is read for what it is: only
 * `false`, or no flag at all, says the call need not declare. One that is
 * neither a flag nor a binding a run fills in is refused, declared or not: what
 * a client would take it for is not known.
 */
export function environmentDeclarationRefusal(environment: Environment, actionName: string, params: Readonly<Record<string, unknown>>, declared: unknown): EnvironmentCallRefusal | undefined {
  const rule = environment.actions[actionName]?.consequences;
  if (rule === undefined) return undefined;
  const name = `${environment.id}.${actionName}`;
  if (rule !== "declared") {
    const flag = Object.hasOwn(params, rule.declaredWhen) ? params[rule.declaredWhen] : undefined;
    const bound = typeof flag === "object" && flag !== null && !Array.isArray(flag);
    if (flag !== undefined && typeof flag !== "boolean" && !bound) return { code: "environment.invalid_params", message: `Parameter ${rule.declaredWhen} of ${name} must be true or false. Nothing was done.` };
    if (flag === undefined || flag === false) return undefined;
  }
  if (declared !== undefined && declared !== null) return undefined;
  return {
    code: "environment.consequences_undeclared",
    message: `${name} must say what it would lastingly do: give its consequences, as a list of Core's classes, or an empty list when it would leave nothing behind. Nothing was done.`
  };
}
