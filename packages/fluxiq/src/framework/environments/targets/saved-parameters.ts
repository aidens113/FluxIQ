import { environmentNodeParamSites, environmentParamsWith, type EnvironmentAction, type EnvironmentNode } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject, JsonValue } from "../../../core/index.ts";
import { environmentNodeIdentityRecord, type EnvironmentNodeRules } from "../../../runtime/environment-nodes/index.ts";

/**
 * An action's parameters as a saved step keeps them: every node parameter, at
 * the top level or below it, is replaced by its target's identity record, so a
 * replay finds the target by what it is rather than by an id or a ref that held
 * only for one view. `nodes` gives each target, and `bound` each binding to a
 * row's node (`environmentRowBinding`), by its path. The other parameters stay
 * as given. A node parameter with neither is left out, as is a value standing
 * above where node ids belong, whatever it holds.
 */
export function environmentSavedParameters(
  rules: EnvironmentNodeRules,
  action: EnvironmentAction,
  params: Readonly<Record<string, JsonValue | EnvironmentNode | undefined>>,
  nodes: Readonly<Record<string, EnvironmentNode>>,
  bound: Readonly<Record<string, JsonObject>> = {}
): JsonObject {
  const replaced: Record<string, unknown> = {};
  for (const { path, above } of environmentNodeParamSites(action, params)) {
    const node = above ? undefined : nodes[path];
    replaced[path] = node ? environmentNodeIdentityRecord(rules, node) : above ? undefined : bound[path];
  }
  const saved = environmentParamsWith(params, replaced);
  return Object.fromEntries(Object.entries(saved).filter(([, value]) => value !== undefined)) as JsonObject;
}
