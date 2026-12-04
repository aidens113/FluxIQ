import type { Environment } from "@fluxiq/contracts/environment-nodes";
import type { AutomationStudioHostRouteStatePath } from "../../../../runtime/automation-host/index.ts";

/** The `state.*` paths `environmentRouteState` fills, in the environment's own words. */
export function environmentRouteStatePaths(environment: Pick<Environment, "words">): readonly AutomationStudioHostRouteStatePath[] {
  const { view, node } = environment.words;
  return Object.freeze([
    { path: "state.view.controls", description: `The name of every ${node} the ${view} offers an action on, in order, joined with " | ". Absent when it offers none.` },
    { path: "state.view.context", description: `What the ${view} says of itself, one value by name, such as state.view.context.<name>. Absent when it says nothing.` }
  ]);
}
