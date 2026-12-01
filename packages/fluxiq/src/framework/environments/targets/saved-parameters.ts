import { environmentActionNodeParams, type EnvironmentAction, type EnvironmentNode } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject, JsonValue } from "../../../core/index.ts";
import { environmentNodeIdentityRecord, type EnvironmentNodeRules } from "../../../runtime/environment-nodes/index.ts";

/**
 * An action's parameters as a saved step keeps them: every node parameter is
 * replaced by its target's identity record, so a replay finds the target by
 * what it is rather than by an id or a ref that held only for one view. The
 * other parameters stay as given. A node parameter with no node is left out.
 */
export function environmentSavedParameters(rules: EnvironmentNodeRules, action: EnvironmentAction, params: Readonly<Record<string, JsonValue | EnvironmentNode | undefined>>, nodes: Readonly<Record<string, EnvironmentNode>>): JsonObject {
  const nodeParams = new Set(environmentActionNodeParams(action));
  const saved: JsonObject = {};
  for (const [name, value] of Object.entries(params)) {
    if (value === undefined) continue;
    if (!nodeParams.has(name)) {
      saved[name] = value as JsonValue;
      continue;
    }
    const node = nodes[name];
    if (node) saved[name] = environmentNodeIdentityRecord(rules, node) as unknown as JsonObject;
  }
  return saved;
}
