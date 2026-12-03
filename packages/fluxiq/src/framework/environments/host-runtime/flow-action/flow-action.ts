import type { Environment, EnvironmentAction } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import type { AutomationStudioFlowNode } from "../../../../flows/executable/graph/index.ts";
import type { EnvironmentNames } from "../../names/index.ts";

/** Core's node for an output its parameters name, which a recorded act runs as. */
const POLICY_ACTION = "builtin.policy.action";

/** One environment action as a Flow's node holds it. */
export type EnvironmentFlowAction = { name: string; action: EnvironmentAction; parameters: JsonObject };

/**
 * The environment action a Flow node runs, with the parameters it holds, or
 * nothing when it runs none: its own node (`<environment>.<action>`), or Core's
 * action node naming that output.
 */
export function environmentFlowAction(environment: Environment, names: EnvironmentNames, node: Pick<AutomationStudioFlowNode, "definitionId" | "parameterValues">): EnvironmentFlowAction | undefined {
  const values = node.parameterValues ?? {};
  const wrapped = node.definitionId === POLICY_ACTION;
  const outputId = wrapped ? values.outputId : node.definitionId;
  const name = typeof outputId === "string" ? names.actionOf(outputId.trim()) : undefined;
  const action = name === undefined ? undefined : environment.actions[name];
  if (name === undefined || action === undefined) return undefined;
  const held = wrapped ? values.parameters : values;
  return { name, action, parameters: isObject(held) ? held : {} };
}

function isObject(value: JsonValue | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
