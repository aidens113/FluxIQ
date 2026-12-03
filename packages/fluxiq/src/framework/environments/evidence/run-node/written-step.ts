import { environmentNodeParamSites, environmentParamAt, type EnvironmentNode, type EnvironmentNodeAttributeMap } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import { automationStudioFlowDraftHoldsBinding, automationStudioFlowDraftIsBindingForm } from "../../../../runtime/flow-authoring/draft/index.ts";
import { AUTOMATION_STUDIO_NODE_WRITTEN_CODE, type AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../runtime/llm/index.ts";
import type { AutomationStudioActionConsequence } from "../../../../runtime/action-permission-requests/index.ts";
import { isAutomationNodeParameterStateBinding } from "../../../automation-service/nodes/index.ts";
import { environmentStepConsequences } from "../../dispatch/index.ts";
import { environmentCallRefusal, environmentDeclarationRefusal, EnvironmentInvalidLastingActError } from "../../permission/index.ts";
import { environmentRowBinding, environmentSavedNode, environmentSavedParameters } from "../../targets/index.ts";
import { environmentClientSession } from "../../views/index.ts";
import type { EnvironmentCallContext } from "../call-context.ts";
import { environmentNamedTarget } from "../named-target.ts";
import { environmentRefusal } from "../refusal.ts";
import type { EnvironmentNodeCall } from "./call-input.ts";
import type { EnvironmentNodeCallScope } from "./call-scope.ts";
import { environmentNodeStatement } from "./statement.ts";

/**
 * A written step: `core.run_node` with `write: true`. It meets every check a
 * live call meets before it would act, then stops: each parameter is held to
 * the action's own schema (a binding the model wrote, `$input`, `$row` or
 * `$step`, counts as given at any depth, since its value exists only when the
 * Flow runs), and each node id, at the top level or below it, must be one the
 * model was shown, still in the newest view, still reading as it was shown (a
 * node that changed is refused with the view as it now stands), and offering
 * the action. Nothing reaches the client, so nobody is asked: the build's test
 * and Core's plan-time gate ask, with the consequences the step carries.
 *
 * A node parameter holds an id, or the node of the row a repeat is on
 * (`environmentRowBinding`), and nothing else: no other binding, none that
 * stands above where ids belong, and no identity record, which only Core
 * writes, so the model can never name a target by attributes it was not shown.
 * A step bound to its row's node carries the class its action always has and
 * whatever the model declared (`environmentStepConsequences`): which row's node
 * it lands on is judged before each act, and one that would do more is refused.
 *
 * A step that must say what it would lastingly do and does not is refused
 * (`environmentDeclarationRefusal`), and so is one the environment's own check
 * refuses (`environmentCallRefusal`), as a live call is.
 *
 * It answers Core's written code, which is the only answer Core marks a step
 * written by, with the step as the Flow keeps it.
 */
export function writeEnvironmentStep(context: EnvironmentCallContext, call: EnvironmentNodeCall, input: EnvironmentNodeCallScope): AutomationStudioLlmEvidenceToolExecutionResult {
  const { environment, rules, store, views } = context;
  const action = environment.actions[call.actionName]!;
  const shape = action.params.shape;
  const sites = environmentNodeParamSites(action, call.params);
  // What stands where an id belongs is checked below, unless it is a string, which the schema may hold to more.
  const targets = new Set(sites.filter(({ value }) => typeof value !== "string").map(({ path }) => path));
  const issues: string[] = Object.keys(call.params).filter((key) => !Object.hasOwn(shape, key)).map((key) => `${key}: not a parameter of ${call.node}`);
  for (const [name, schema] of Object.entries(shape)) {
    const value = call.params[name];
    const checked = schema.safeParse(value);
    if (checked.success) continue;
    if (value === undefined) issues.push(`${name}: required`);
    else issues.push(...checked.error.issues.filter((issue) => !excused(call.params, targets, [name, ...issue.path])).map((issue) => `${[name, ...issue.path].join(".")}: ${issue.message}`));
  }
  if (issues.length > 0) return environmentRefusal("environment.invalid_params", `The parameters do not fit ${call.node}.`, { issues });
  const undeclared = environmentDeclarationRefusal(environment, call.actionName, call.params, input.value.consequences);
  if (undeclared) return environmentRefusal(undeclared.code, undeclared.message);
  const scope = { projectId: input.projectId, flowId: input.flowId };
  const nodes: Record<string, EnvironmentNode> = {};
  const bound: Record<string, JsonObject> = {};
  for (const { path, value, above } of sites) {
    const row = above ? undefined : environmentRowBinding(value as JsonValue);
    if (row !== undefined) {
      bound[path] = row;
      continue;
    }
    if (above || typeof value !== "string") return environmentRefusal("environment.target_unsaved", `Parameter ${path} takes an id shown in the current ${environment.words.view}, or the node of the row a repeat is on as {"$row": <field>}.`, { parameter: path });
    const session = environmentClientSession(environment, store);
    if (!session.ok) return environmentRefusal(session.code, session.message);
    const named = environmentNamedTarget(context, scope, session.view, value, call.actionName);
    if (named.ok) {
      nodes[path] = named.node;
      continue;
    }
    if (named.code !== "environment.node.changed") return environmentRefusal(named.code, named.message, { parameter: path });
    const rendering = views.present(scope, session.view);
    return environmentRefusal(named.code, `Node ${value} has changed since it was shown. Nothing was written; here is the ${environment.words.view} as it stands now.`, { parameter: path, view: rendering.text, settled: rendering.settled });
  }
  const savedParams = environmentSavedParameters(rules, action, call.params, nodes, bound);
  const attributes: Record<string, EnvironmentNodeAttributeMap> = {};
  for (const path of Object.keys(nodes)) attributes[path] = environmentSavedNode(environmentParamAt(savedParams, path))?.attributes ?? {};
  const actionCall = { action: call.actionName, params: call.params, nodes: attributes };
  // What a binding stands for exists only when the Flow runs, so there is no call to check yet.
  if (environment.check !== undefined && !Object.values(call.params).some((value) => automationStudioFlowDraftHoldsBinding(value) || isAutomationNodeParameterStateBinding(value))) {
    const session = environmentClientSession(environment, store);
    if (!session.ok) return environmentRefusal(session.code, session.message);
    const refused = environmentCallRefusal(context, actionCall, session.view);
    if (refused) return environmentRefusal(refused.code, refused.message);
  }
  let consequences: AutomationStudioActionConsequence[];
  try {
    consequences = environmentStepConsequences(environment, actionCall, call.declared, Object.keys(bound).length > 0);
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

/** Whether the schema's issue at `path` is about a value the schema does not judge: a binding there or above it, or what stands where an id belongs. */
function excused(params: JsonObject, targets: ReadonlySet<string>, path: readonly (string | number)[]): boolean {
  return path.some((_, at) => {
    const here = path.slice(0, at + 1).join(".");
    const value = environmentParamAt(params, here) as JsonValue | undefined;
    return targets.has(here) || automationStudioFlowDraftIsBindingForm(value) || isAutomationNodeParameterStateBinding(value);
  });
}
