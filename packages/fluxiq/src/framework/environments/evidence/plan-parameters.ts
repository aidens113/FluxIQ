import { environmentNodeParamSites, environmentParamAt, type EnvironmentActionCall, type EnvironmentNode, type EnvironmentNodeAttributeMap } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject, JsonValue } from "../../../core/index.ts";
import type { AutomationStudioActionConsequence, AutomationStudioActionPermissionCheck } from "../../../runtime/action-permission-requests/index.ts";
import type { AutomationStudioLlmEvidenceRuntimeBinding } from "../../../runtime/llm/index.ts";
import { environmentStepConsequences } from "../dispatch/index.ts";
import { environmentActionDeclaration, environmentDeclarationRefusal, EnvironmentInvalidLastingActError } from "../permission/index.ts";
import { environmentRowBinding, environmentSavedNode, environmentSavedParameters } from "../targets/index.ts";
import { environmentClientSession } from "../views/index.ts";
import type { EnvironmentCallContext } from "./call-context.ts";
import { environmentNamedTarget } from "./named-target.ts";

type PlanNodeResolution = Awaited<ReturnType<NonNullable<AutomationStudioLlmEvidenceRuntimeBinding["resolvePlanNodeParameters"]>>>;

/**
 * A planned step of one of the environment's nodes, made concrete: a node
 * parameter, at the top level or below it, naming an id the model was shown
 * becomes that node's identity record, one bound to the node of the row a
 * repeat is on keeps that binding (`environmentRowBinding`), and anything else
 * is refused rather than saved raw. A parameter that already holds a record
 * stands only where the host wrote it (a draft step's, which ran with what was
 * resolved, or a step the Flow already holds): where the model wrote it
 * (`writtenByModel`, or named in `modelWrittenParameters`) it is refused, so
 * the model names a target only by an id it was shown, never by attributes it
 * was not. A row's own node written out is refused whoever wrote it: only a
 * run's rows hold one. A step of an action that must say what it would lastingly
 * do, and does not, is refused: it would otherwise reach the client with nobody
 * asked. (A step a Flow already holds that declared nothing never comes here:
 * Core leaves it as it is.) A step that would lastingly act every time the Flow
 * runs, by the environment's word or the step's own declaration, asks Core's
 * permission gate and answers `needs_permission` when refused. What a step
 * bound to its row's node may lastingly do is asked the same way, before any
 * row exists, and nothing it did not ask for is ever done.
 */
export async function resolveEnvironmentPlanParameters(
  context: EnvironmentCallContext,
  input: {
    projectId: string;
    flowId: string;
    nodeDefinitionId: string;
    parameters: JsonObject;
    permission: AutomationStudioActionPermissionCheck;
    declaredConsequences?: readonly AutomationStudioActionConsequence[] | undefined;
    writtenByModel?: true;
    modelWrittenParameters?: readonly string[];
  }
): Promise<PlanNodeResolution> {
  const { environment, rules, names, store } = context;
  const actionName = names.actionOf(input.nodeDefinitionId);
  if (actionName === undefined) return { status: "unchanged" };
  const action = environment.actions[actionName]!;
  const undeclared = environmentDeclarationRefusal(environment, actionName, input.parameters, input.declaredConsequences);
  if (undeclared) return { status: "refused", issueCodes: [undeclared.code], issues: [{ code: undeclared.code, field: "consequences" }] };
  const named: Record<string, EnvironmentNode> = {};
  const bound: Record<string, JsonObject> = {};
  const attributes: Record<string, EnvironmentNodeAttributeMap> = {};
  const kept: Record<string, JsonValue> = {};
  const refused = (code: string, field: string): PlanNodeResolution => ({ status: "refused", issueCodes: [code], issues: [{ code, field }] });
  for (const { path, value, above } of environmentNodeParamSites(action, input.parameters)) {
    const row = above ? undefined : environmentRowBinding(value as JsonValue);
    if (row !== undefined) {
      bound[path] = row;
      continue;
    }
    const saved = above ? undefined : environmentSavedNode(value);
    const modelWrote = input.writtenByModel === true || (input.modelWrittenParameters ?? []).includes(path.split(".")[0]!);
    if (saved && !modelWrote) {
      kept[path] = value as JsonValue;
      attributes[path] = saved.attributes;
      continue;
    }
    if (above || typeof value !== "string") return refused("environment.target_unsaved", path);
    const session = environmentClientSession(environment, store);
    if (!session.ok) return refused(session.code, path);
    const resolved = environmentNamedTarget(context, { projectId: input.projectId, flowId: input.flowId }, session.view, value, actionName);
    if (!resolved.ok) return refused(resolved.code, path);
    named[path] = resolved.node;
  }
  const parameters = environmentSavedParameters(rules, action, input.parameters, named, { ...bound, ...(kept as Record<string, JsonObject>) });
  for (const path of Object.keys(named)) attributes[path] = environmentSavedNode(environmentParamAt(parameters, path))?.attributes ?? {};
  const call: EnvironmentActionCall = { action: actionName, params: input.parameters, nodes: attributes };
  let consequences: AutomationStudioActionConsequence[];
  try {
    consequences = environmentStepConsequences(environment, call, input.declaredConsequences ?? [], Object.keys(bound).length > 0);
  } catch (error) {
    if (error instanceof EnvironmentInvalidLastingActError) return { status: "refused", issueCodes: [error.code] };
    throw error;
  }
  if (consequences.length > 0) {
    const session = environmentClientSession(environment, store);
    const verdict = await input.permission(environmentActionDeclaration(environment, call, consequences, session.ok ? session.view : undefined));
    if (!verdict.permitted) return { status: "needs_permission", missing: verdict.missing, requestId: verdict.requestId };
  }
  return JSON.stringify(parameters) === JSON.stringify(input.parameters) ? { status: "unchanged" } : { status: "resolved", parameters };
}
