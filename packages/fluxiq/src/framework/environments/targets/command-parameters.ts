import { environmentParamsWith, type EnvironmentNode } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../core/index.ts";

/** A call's parameters as its client receives them: the client's own ref wherever a target stood, `nodes` giving each target by its path, and the first target's ref. */
export function environmentCommandParameters(params: JsonObject, nodes: Readonly<Record<string, EnvironmentNode>>): { parameters: JsonObject; ref?: string } {
  const refs = Object.fromEntries(Object.entries(nodes).map(([path, node]) => [path, node.ref]));
  const first = Object.values(nodes)[0];
  return { parameters: environmentParamsWith(params, refs), ...(first === undefined ? {} : { ref: first.ref }) };
}
