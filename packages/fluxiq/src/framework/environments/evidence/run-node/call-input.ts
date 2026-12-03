import { environmentNodeParamSites, environmentParamsWith, type EnvironmentAction } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../../core/index.ts";
import { isAutomationStudioActionConsequence, type AutomationStudioActionConsequence } from "../../../../runtime/action-permission-requests/index.ts";

/**
 * One `core.run_node` call of an environment's node, as read: the action it
 * runs, its parameters as the model named them (a node parameter holding an id
 * shown in the view), and what the model declared running it would lastingly do.
 */
export type EnvironmentNodeCall = { actionName: string; node: string; params: JsonObject; declared: AutomationStudioActionConsequence[] };

/** A call read, or why it cannot be. */
export type EnvironmentNodeCallReading = { ok: true; call: EnvironmentNodeCall } | { ok: false; code: string; message: string };

/**
 * Reads a `core.run_node` value for one of the environment's actions. A node
 * parameter, at the top level or below it, may be written as the bare id or as
 * `{ "handle": "<id>" }`, the form Core's `core.run_node` description teaches; both mean the id. A
 * declaration that is not a list of Core's consequence classes is refused, as
 * the permission gate could not read it.
 */
export function readEnvironmentNodeCall(actionName: string, node: string, action: EnvironmentAction, value: JsonObject): EnvironmentNodeCallReading {
  const given = value.parameters ?? {};
  if (!isRecord(given)) return { ok: false, code: "environment.invalid_params", message: `The parameters of ${node} must be an object.` };
  const named: Record<string, string> = {};
  for (const { path, value: at, above } of environmentNodeParamSites(action, given)) {
    if (!above && isRecord(at) && Object.keys(at).length === 1 && typeof at.handle === "string") named[path] = at.handle;
  }
  const params = environmentParamsWith(given, named);
  const declared = value.consequences;
  if (declared === undefined || declared === null) return { ok: true, call: { actionName, node, params, declared: [] } };
  if (!Array.isArray(declared) || !declared.every(isAutomationStudioActionConsequence)) {
    return { ok: false, code: "environment.consequences_unreadable", message: `The consequences of ${node} must be a list of Core's consequence classes.` };
  }
  return { ok: true, call: { actionName, node, params, declared: [...declared] } };
}

function isRecord(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
