import { environmentActionNodeParams, type EnvironmentActionCall, type EnvironmentNode, type EnvironmentNodeAttributeMap } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../core/index.ts";
import type { AutomationStudioActionPermissionCheck } from "../../../runtime/action-permission-requests/index.ts";
import type { AutomationStudioLlmEvidenceRuntimeBinding } from "../../../runtime/llm/index.ts";
import { environmentActConsequences, environmentActionDeclaration, environmentLastingActs, EnvironmentInvalidLastingActError } from "../permission/index.ts";
import { environmentSavedNode, environmentSavedParameters } from "../targets/index.ts";
import { environmentClientSession } from "../views/index.ts";
import type { EnvironmentCallContext } from "./call-context.ts";

type PlanNodeResolution = Awaited<ReturnType<NonNullable<AutomationStudioLlmEvidenceRuntimeBinding["resolvePlanNodeParameters"]>>>;

/**
 * A planned step of one of the environment's nodes, made concrete: a node
 * parameter naming an id the model was shown becomes that node's identity
 * record, and anything else is refused rather than saved raw. A parameter that
 * already holds a record stands only where the host wrote it (a draft step's,
 * which ran with what was resolved, or a step the Flow already holds): where
 * the model wrote it (`writtenByModel`, or named in `modelWrittenParameters`)
 * it is refused, so the model names a target only by an id it was shown, never
 * by attributes it was not. A step that would lastingly act every time the
 * Flow runs asks Core's permission gate and answers `needs_permission` when
 * refused.
 */
export async function resolveEnvironmentPlanParameters(
  context: EnvironmentCallContext,
  input: { projectId: string; flowId: string; nodeDefinitionId: string; parameters: JsonObject; permission: AutomationStudioActionPermissionCheck; writtenByModel?: true; modelWrittenParameters?: readonly string[] }
): Promise<PlanNodeResolution> {
  const { environment, rules, names, store, views } = context;
  const actionName = names.actionOf(input.nodeDefinitionId);
  if (actionName === undefined) return { status: "unchanged" };
  const action = environment.actions[actionName]!;
  const nodeParams = environmentActionNodeParams(action);
  const named: Record<string, EnvironmentNode> = {};
  const attributes: Record<string, EnvironmentNodeAttributeMap> = {};
  const kept: JsonObject = {};
  for (const name of nodeParams) {
    const value = input.parameters[name];
    if (value === undefined) continue;
    const saved = environmentSavedNode(value);
    const modelWrote = input.writtenByModel === true || (input.modelWrittenParameters ?? []).includes(name);
    if (saved && !modelWrote) {
      kept[name] = value;
      attributes[name] = saved.attributes;
      continue;
    }
    if (typeof value !== "string") return { status: "refused", issueCodes: ["environment.target_unsaved"], issues: [{ code: "environment.target_unsaved", field: name }] };
    const session = environmentClientSession(environment, store);
    if (!session.ok) return { status: "refused", issueCodes: [session.code], issues: [{ code: session.code, field: name }] };
    const resolved = views.resolve({ projectId: input.projectId, flowId: input.flowId }, session.view, value, actionName);
    if (!resolved.ok) return { status: "refused", issueCodes: [resolved.code], issues: [{ code: resolved.code, field: name }] };
    named[name] = resolved.node;
  }
  const parameters = { ...environmentSavedParameters(rules, action, input.parameters, named), ...kept };
  for (const name of Object.keys(named)) attributes[name] = environmentSavedNode(parameters[name])?.attributes ?? {};
  const call: EnvironmentActionCall = { action: actionName, params: input.parameters, nodes: attributes };
  let consequences: ReturnType<typeof environmentActConsequences>;
  try {
    consequences = environmentActConsequences(environmentLastingActs(environment, call));
  } catch (error) {
    if (error instanceof EnvironmentInvalidLastingActError) return { status: "refused", issueCodes: [error.code] };
    throw error;
  }
  if (consequences.length > 0) {
    const verdict = await input.permission(environmentActionDeclaration(environment, call, consequences));
    if (!verdict.permitted) return { status: "needs_permission", missing: verdict.missing, requestId: verdict.requestId };
  }
  return Object.keys(named).length === 0 ? { status: "unchanged" } : { status: "resolved", parameters };
}
