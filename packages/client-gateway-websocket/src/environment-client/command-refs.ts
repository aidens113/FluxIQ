import { environmentActionNodeParams, type Environment } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "@fluxiq/contracts/core";

/**
 * One command's parameters split in two: the client's own refs (what each
 * node-id parameter holds) and every other parameter. Core sends a node
 * parameter as the client's ref, never as its own id.
 */
export function environmentCommandRefs(environment: Environment, actionName: string, parameters: JsonObject | undefined): { refs: Record<string, string>; params: JsonObject } {
  const action = environment.actions[actionName];
  const nodeParams = new Set(action === undefined ? [] : environmentActionNodeParams(action));
  const refs: Record<string, string> = {};
  const params: JsonObject = {};
  for (const [name, value] of Object.entries(parameters ?? {})) {
    if (nodeParams.has(name) && typeof value === "string") refs[name] = value;
    else params[name] = value;
  }
  return { refs, params };
}
