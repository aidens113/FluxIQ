import { environmentActionNodeParams, type EnvironmentNode, type EnvironmentNodeAttributeMap } from "@fluxiq/contracts/environment-nodes";
import { automationStudioFlowDraftIsBindingForm } from "../../../../runtime/flow-authoring/draft/index.ts";
import { AUTOMATION_STUDIO_NODE_WRITTEN_CODE, type AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../runtime/llm/index.ts";
import type { AutomationStudioActionConsequence } from "../../../../runtime/action-permission-requests/index.ts";
import { environmentCallConsequences, EnvironmentInvalidLastingActError } from "../../permission/index.ts";
import { environmentSavedNode, environmentSavedParameters } from "../../targets/index.ts";
import { environmentClientSession } from "../../views/index.ts";
import type { EnvironmentCallContext } from "../call-context.ts";
import { environmentRefusal } from "../refusal.ts";
import type { EnvironmentNodeCall } from "./call-input.ts";
import type { EnvironmentNodeCallScope } from "./call-scope.ts";
import { environmentNodeStatement } from "./statement.ts";

/**
 * A written step: `core.run_node` with `write: true`. It meets every check a
 * live call meets before it would act, then stops: each parameter is held to
 * the action's own schema (a binding the model wrote, `$input`, `$row` or
 * `$step`, counts as given, since its value exists only when the Flow runs),
 * and each node id must be one the model was shown, still in the newest view,
 * still reading as it was shown (a node that changed is refused with the view
 * as it now stands), and offering the action. Nothing reaches the client, so
 * nobody is asked: the build's test and Core's plan-time gate ask, with the
 * consequences the step carries. A node parameter holds an id and nothing
 * else: not a binding, and not an identity record, which only Core writes, so
 * the model can never name a target by attributes it was not shown.
 *
 * It answers Core's written code, which is the only answer Core marks a step
 * written by, with the step as the Flow keeps it.
 */
export function writeEnvironmentStep(context: EnvironmentCallContext, call: EnvironmentNodeCall, input: EnvironmentNodeCallScope): AutomationStudioLlmEvidenceToolExecutionResult {
  const { environment, rules, store, views } = context;
  const action = environment.actions[call.actionName]!;
  const shape = action.params.shape;
  const nodeParams = new Set(environmentActionNodeParams(action));
  const issues: string[] = Object.keys(call.params).filter((key) => !Object.hasOwn(shape, key)).map((key) => `${key}: not a parameter of ${call.node}`);
  for (const [name, schema] of Object.entries(shape)) {
    const value = call.params[name];
    if (value === undefined) {
      if (!schema.safeParse(undefined).success) issues.push(`${name}: required`);
      continue;
    }
    if (nodeParams.has(name) || automationStudioFlowDraftIsBindingForm(value)) continue;
    const checked = schema.safeParse(value);
    if (!checked.success) issues.push(...checked.error.issues.map((issue) => `${[name, ...issue.path].join(".")}: ${issue.message}`));
  }
  if (issues.length > 0) return environmentRefusal("environment.invalid_params", `The parameters do not fit ${call.node}.`, { issues });
  const scope = { projectId: input.projectId, flowId: input.flowId };
  const nodes: Record<string, EnvironmentNode> = {};
  for (const name of nodeParams) {
    const value = call.params[name];
    if (value === undefined) continue;
    if (typeof value !== "string") return environmentRefusal("environment.target_unsaved", `Parameter ${name} takes an id shown in the current ${environment.words.view}.`, { parameter: name });
    const session = environmentClientSession(environment, store);
    if (!session.ok) return environmentRefusal(session.code, session.message);
    const named = views.resolve(scope, session.view, value, call.actionName);
    if (named.ok) {
      nodes[name] = named.node;
      continue;
    }
    if (named.code !== "environment.node.changed") return environmentRefusal(named.code, named.message, { parameter: name });
    const rendering = views.present(scope, session.view);
    return environmentRefusal(named.code, `Node ${value} has changed since it was shown. Nothing was written; here is the ${environment.words.view} as it stands now.`, { parameter: name, view: rendering.text, settled: rendering.settled });
  }
  const savedParams = environmentSavedParameters(rules, action, call.params, nodes);
  const attributes: Record<string, EnvironmentNodeAttributeMap> = {};
  for (const name of Object.keys(nodes)) attributes[name] = environmentSavedNode(savedParams[name])?.attributes ?? {};
  let consequences: AutomationStudioActionConsequence[];
  try {
    consequences = environmentCallConsequences(environment, { action: call.actionName, params: call.params, nodes: attributes }, call.declared);
  } catch (error) {
    if (error instanceof EnvironmentInvalidLastingActError) return environmentRefusal(error.code, error.message);
    throw error;
  }
  const statement = environmentNodeStatement({ call, action, shownParams: call.params, savedParams, consequences });
  return {
    kind: "llm_evidence_tool_execution",
    evidence: { ok: true, node: call.node, status: "written" },
    effectApplied: false,
    resultCode: AUTOMATION_STUDIO_NODE_WRITTEN_CODE,
    draft: { ...statement, proposes: true, written: true }
  };
}
