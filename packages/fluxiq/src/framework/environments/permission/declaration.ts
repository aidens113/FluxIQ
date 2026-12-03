import type { Environment, EnvironmentActionCall } from "@fluxiq/contracts/environment-nodes";
import type { AutomationStudioActionConsequence, AutomationStudioActionDeclaration } from "../../../runtime/action-permission-requests/index.ts";
import { environmentShownWords } from "../targets/index.ts";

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
  const name = target === undefined ? undefined : environmentShownWords.name(environment, target)?.slice(0, 200);
  const kind = target === undefined ? undefined : environmentShownWords.kind(environment, target)?.slice(0, 200);
  return { consequences, control: { name: name ?? environment.words.node, ...(kind === undefined || kind === name ? {} : { kind }) }, verb: call.action, effect: "mutate" };
}
