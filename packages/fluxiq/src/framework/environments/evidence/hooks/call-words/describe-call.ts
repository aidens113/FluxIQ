import { environmentNodeParamSites, type EnvironmentAction, type EnvironmentNode } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../../../core/index.ts";
import { screenedEnvironmentViewText } from "../../../../../runtime/environment-nodes/index.ts";
import { AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, type AutomationStudioLlmEvidenceRuntimeBinding } from "../../../../../runtime/llm/index.ts";
import { environmentSavedNode, environmentSavedParameters } from "../../../targets/index.ts";
import { environmentClientSession } from "../../../views/index.ts";
import type { EnvironmentCallContext } from "../../call-context.ts";
import { readEnvironmentNodeCall } from "../../run-node/index.ts";
import { environmentNodeWords } from "./node-words.ts";

type Describe = NonNullable<AutomationStudioLlmEvidenceRuntimeBinding["describeCall"]>;

/**
 * What a call of one of the environment's actions names (`describeCall`):
 *
 * - `target`: the first node it names that a person has words for
 *   (`environmentNodeWords`). An id is read as the model was shown it, so one it
 *   was not shown names nothing; one whose node has gone or changed since a call
 *   named it keeps the words it had (`named`), as Core asks again once the call
 *   that took it away has run, and an id never names another node. A step that
 *   holds a target's identity record is named from that.
 * - `text`: the words it gives, where exactly one parameter that is not a node is
 *   text. Only into nodes it looked up, named and found to hold nothing secret
 *   (a saved record no longer says), and never text shaped like a credential.
 * - `wouldRunWith`: the parameters its answer's `draft.ranWith` would keep, each
 *   target as its identity record, so a lasting act is known again before it is
 *   sent. Only where every target is named by an id that resolves.
 *
 * `shown` says whether what the model was shown may be looked up now; without it
 * an id names nothing new. It sends the client nothing and shows the model nothing.
 */
export function describeEnvironmentCall(context: EnvironmentCallContext, input: Parameters<Describe>[0], known: { shown: boolean; named: Map<string, string> }): ReturnType<Describe> {
  const { environment, names, rules, store, views } = context;
  if (input.toolId !== AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID || typeof input.value.node !== "string") return undefined;
  const actionName = names.actionOf(input.value.node);
  const action = actionName === undefined ? undefined : environment.actions[actionName];
  if (actionName === undefined || action === undefined) return undefined;
  const reading = readEnvironmentNodeCall(actionName, input.value.node, action, input.value);
  if (!reading.ok) return undefined;
  const params = reading.call.params;
  const scope = { projectId: input.projectId, flowId: input.flowId };
  const session = known.shown ? environmentClientSession(environment, store) : undefined;
  const named: Record<string, EnvironmentNode> = {};
  const targets: Pick<EnvironmentNode, "attributes" | "secret">[] = [];
  let target: string | undefined;
  let allById = true;
  for (const { path, value, above } of environmentNodeParamSites(action, params)) {
    const found = !above && typeof value === "string" && session?.ok === true ? views.resolve(scope, session.view, value) : undefined;
    const node = found?.ok ? found.node : above ? undefined : environmentSavedNode(value);
    const words = node === undefined ? (typeof value === "string" ? known.named.get(value) : undefined) : environmentNodeWords(environment, node);
    target ??= words;
    if (node !== undefined) targets.push(node);
    if (!found?.ok) {
      allById = false;
      continue;
    }
    named[path] = found.node;
    if (words !== undefined) known.named.set(String(value), words);
  }
  const secret = targets.some((node) => (node.secret ?? []).length > 0);
  const takesNodes = environmentNodeParamSites(action, params).length > 0;
  const text = takesNodes && (!allById || target === undefined || secret) ? undefined : givenText(action, params);
  const parsed = allById && Object.keys(named).length > 0 ? action.params.safeParse(params) : undefined;
  const wouldRunWith = parsed?.success === true ? environmentSavedParameters(rules, action, parsed.data as JsonObject, named) : undefined;
  if (target === undefined && text === undefined && wouldRunWith === undefined) return undefined;
  return { ...(target === undefined ? {} : { target }), ...(text === undefined ? {} : { text }), ...(wouldRunWith === undefined ? {} : { wouldRunWith }) };
}

/** The one parameter of text a call gives beside its nodes; nothing where it gives none, or more than one to choose between. */
function givenText(action: EnvironmentAction, params: JsonObject): string | undefined {
  const nodes = new Set(environmentNodeParamSites(action, params).map(({ path }) => path.split(".")[0]));
  const texts = Object.entries(params).flatMap(([name, value]) => (!nodes.has(name) && typeof value === "string" && value.trim() ? [value] : []));
  return texts.length === 1 && screenedEnvironmentViewText(texts[0]!) === texts[0] ? texts[0] : undefined;
}
