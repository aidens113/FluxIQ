import { isEnvironmentNodeIdSchema } from "../node-id/index.ts";
import type { EnvironmentAction } from "./type.ts";

/** The names of an action's parameters that take an environment node id. */
export function environmentActionNodeParams(action: EnvironmentAction): readonly string[] {
  return Object.entries(action.params.shape)
    .filter(([, schema]) => isEnvironmentNodeIdSchema(schema))
    .map(([name]) => name);
}
