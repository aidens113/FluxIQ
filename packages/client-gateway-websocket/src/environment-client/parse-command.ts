import type { JsonObject } from "@fluxiq/contracts/core";
import type { Environment, EnvironmentAction } from "@fluxiq/contracts/environment-nodes";
import { environmentActionName } from "./action-name.ts";
import { environmentCommandRefs } from "./command/index.ts";

/** A `server.execute_action` read against the definition: the declared action with its refs and parameters, or why it is refused. */
export type EnvironmentCommandParse =
  | { ok: true; name: string; action: EnvironmentAction; refs: Record<string, string>; params: JsonObject }
  | { ok: false; error: string; message: string };

/** Reads a command's `actionType` and parameters: the action must be declared and its parameters must satisfy it. */
export function environmentParseCommand(environment: Environment, actionType: string, parameters: JsonObject | undefined): EnvironmentCommandParse {
  const name = environmentActionName(environment, actionType);
  if (name === undefined) return { ok: false, error: "environment.unknown_action", message: `${actionType} is not an action of ${environment.id}.` };
  const action = environment.actions[name]!;
  const given = environmentCommandRefs(environment, name, parameters);
  const parsed = action.params.safeParse({ ...given.params, ...given.refs });
  if (!parsed.success) {
    return { ok: false, error: "environment_client.invalid_params", message: parsed.error.issues.map((issue) => `${issue.path.join(".")} ${issue.message}`).join("; ") };
  }
  return { ok: true, name, action, refs: given.refs, params: given.params };
}
