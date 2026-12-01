import type { Environment, EnvironmentActionCall, EnvironmentNodeAttributeMap, EnvironmentNodeModelFormat } from "@fluxiq/contracts/environment-nodes";
import type { AutomationStudioActionConsequence, AutomationStudioActionDeclaration } from "../../../runtime/action-permission-requests/index.ts";

/**
 * The declaration Core's permission gate reads for a lasting call: what it
 * would cause, the target in the words the model was shown, and the action as
 * the verb. The target's name is its first shown attribute written in quotes
 * (its label), else its first other shown text; its kind is its first shown
 * attribute written as a bare value (a role). A call with no node is named by
 * the environment's own word for one.
 */
export function environmentActionDeclaration(environment: Environment, call: EnvironmentActionCall, consequences: readonly AutomationStudioActionConsequence[]): AutomationStudioActionDeclaration {
  const target = Object.values(call.nodes)[0];
  const name = target === undefined ? undefined : shownText(environment, target, (format) => format === "quoted") ?? shownText(environment, target, (format) => format !== "value");
  const kind = target === undefined ? undefined : shownText(environment, target, (format) => format === "value");
  return { consequences, control: { name: name ?? environment.words.node, ...(kind === undefined || kind === name ? {} : { kind }) }, verb: call.action, effect: "mutate" };
}

function shownText(environment: Environment, attributes: EnvironmentNodeAttributeMap, format: (format: EnvironmentNodeModelFormat | undefined) => boolean): string | undefined {
  for (const [name, declaration] of Object.entries(environment.attributes)) {
    const value = attributes[name];
    if (declaration.showToModel === true && format(declaration.modelFormat) && typeof value === "string" && value.trim() !== "") return value.trim().slice(0, 200);
  }
  return undefined;
}
