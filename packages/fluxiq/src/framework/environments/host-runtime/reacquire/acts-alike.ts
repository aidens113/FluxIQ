import { environmentActionNodeParams, type Environment } from "@fluxiq/contracts/environment-nodes";
import type { JsonValue } from "../../../../core/index.ts";
import { environmentCallConsequences, EnvironmentInvalidLastingActError } from "../../permission/index.ts";
import type { EnvironmentFlowAction } from "../flow-action/index.ts";
import { environmentHeldNodes } from "../item-identity/index.ts";

/**
 * Whether a step acting on the item found afresh would lastingly do nothing
 * more than on the item it was bound to: each node the two hold, as the target
 * of each of the action's node parameters (a list's as its first item). What an
 * environment says of a call may rest on attributes identity does not compare.
 * An act class Core does not know answers no.
 */
export function environmentActsAlike(context: { environment: Environment }, step: EnvironmentFlowAction, bound: JsonValue, found: JsonValue): boolean {
  const fresh = environmentHeldNodes(found);
  try {
    for (const [field, node] of environmentHeldNodes(bound)) {
      const now = fresh.get(field);
      if (now === undefined) return false;
      for (const declared of environmentActionNodeParams(step.action)) {
        const path = declared.replaceAll("*", "0");
        const doing = (attributes: typeof node.attributes) => environmentCallConsequences(context.environment, { action: step.name, params: step.parameters, nodes: { [path]: attributes } }, []);
        const permitted = doing(node.attributes);
        if (doing(now.attributes).some((consequence) => !permitted.includes(consequence))) return false;
      }
    }
    return true;
  } catch (error) {
    if (error instanceof EnvironmentInvalidLastingActError) return false;
    throw error;
  }
}
