import type { Environment, EnvironmentActionCall } from "@fluxiq/contracts/environment-nodes";
import { screenedEnvironmentViewText } from "../../../../runtime/environment-nodes/index.ts";
import type { EnvironmentCallRefusal } from "../check/index.ts";
import { environmentLastingActs } from "../lasting-acts.ts";

/**
 * The refusal of a call made before its build reached the start it was told
 * (`scope.atStart`), so that a step of the build's own goes there and the Flow
 * holds it. Only a call that may be that step passes: one that returns a view,
 * lasts nothing by the environment's word or the model's, and, where the
 * environment tells which calls only move the view (`trace.viewMove`), is one of
 * those. Everything else, reads included, waits, and so does a call the
 * environment's own code cannot judge.
 */
export function environmentStartRefusal(environment: Environment, start: string, call: EnvironmentActionCall, declared: readonly string[]): EnvironmentCallRefusal | undefined {
  if (mayGoThere(environment, call, declared)) return undefined;
  return {
    code: "environment.start_not_reached",
    message: `This starts at ${screenedEnvironmentViewText(start)}, and no step has gone there yet. Nothing was done: go there first, with an action that only moves the ${environment.words.view}.`
  };
}

function mayGoThere(environment: Environment, call: EnvironmentActionCall, declared: readonly string[]): boolean {
  if (environment.actions[call.action]?.returns === "data" || declared.length > 0) return false;
  try {
    if (environmentLastingActs(environment, call).length > 0) return false;
    return environment.trace?.viewMove === undefined || environment.trace.viewMove(call) !== undefined;
  } catch {
    return false;
  }
}
