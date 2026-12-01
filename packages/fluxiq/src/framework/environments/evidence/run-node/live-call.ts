import { environmentActionNodeParams, type EnvironmentActionCall, type EnvironmentNode, type EnvironmentNodeAttributeMap } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import { environmentNodeIdentityRecord } from "../../../../runtime/environment-nodes/index.ts";
import type { AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../runtime/llm/index.ts";
import { environmentActionDeclaration, environmentCallConsequences } from "../../permission/index.ts";
import { environmentActionCommand, environmentSavedParameters } from "../../targets/index.ts";
import { environmentActionReply, environmentClientSession, environmentViewDigest } from "../../views/index.ts";
import type { EnvironmentCallContext } from "../call-context.ts";
import { environmentRefusal } from "../refusal.ts";
import type { EnvironmentNodeCall } from "./call-input.ts";
import type { EnvironmentNodeCallScope } from "./call-scope.ts";
import { environmentNodeStatement } from "./statement.ts";

/**
 * Runs one model call of `core.run_node` on an environment's node, now.
 * Everything that can refuse it does so before the client hears of it:
 * parameters the action's schema refuses, no single client, and every node id
 * that is gone, was never shown, is unknown, or names a node that does not
 * offer the action. A lasting call (the action's `lasting`, `lastingAct` of
 * this call, or what the model declared) asks Core's permission gate first and
 * does nothing unless permitted. The client receives its own refs, never an id.
 *
 * The answer carries the view as it now stands, rendered with the run's ids,
 * and the step as the Flow keeps it: the node `<environment>.<action>` with
 * each target as its identity record and the consequences it carries, so the
 * framework writes it into the draft as any library step.
 */
export async function runEnvironmentLiveCall(context: EnvironmentCallContext, call: EnvironmentNodeCall, input: EnvironmentNodeCallScope): Promise<AutomationStudioLlmEvidenceToolExecutionResult> {
  const { environment, rules, store, port, views } = context;
  const action = environment.actions[call.actionName]!;
  const parsed = action.params.safeParse(call.params);
  if (!parsed.success) return environmentRefusal("environment.invalid_params", `The parameters do not fit ${call.node}.`, { issues: parsed.error.issues.map((issue) => `${issue.path.join(".") || "params"}: ${issue.message}`) });
  const params = parsed.data as JsonObject;
  const session = environmentClientSession(environment, store);
  if (!session.ok) return environmentRefusal(session.code, session.message);
  const scope = { projectId: input.projectId, flowId: input.flowId };
  const before = environmentViewDigest(session.view);
  const nodes: Record<string, EnvironmentNode> = {};
  const attributes: Record<string, EnvironmentNodeAttributeMap> = {};
  for (const name of environmentActionNodeParams(action)) {
    const id = params[name];
    if (id === undefined) continue;
    const named = views.resolve(scope, session.view, String(id), call.actionName);
    if (!named.ok) return environmentRefusal(named.code, named.message, { parameter: name });
    nodes[name] = named.node;
    attributes[name] = environmentNodeIdentityRecord(rules, named.node).attributes;
  }
  const actionCall: EnvironmentActionCall = { action: call.actionName, params, nodes: attributes };
  const consequences = environmentCallConsequences(environment, actionCall, call.declared);
  if (consequences.length > 0) {
    const verdict = await input.permission(environmentActionDeclaration(environment, actionCall, consequences));
    if (!verdict.permitted) return environmentRefusal("permission_required", `${call.node} needs permission to ${consequences.join(", ")}.`, { missing: [...verdict.missing], ...(verdict.declined ? { declined: true } : {}) });
  }
  const refs: JsonObject = { ...params };
  let ref: string | undefined;
  for (const [name, node] of Object.entries(nodes)) {
    refs[name] = node.ref;
    ref ??= node.ref;
  }
  const outcome = await port.execute(session.sessionId, environmentActionCommand(call.node, refs, ref));
  if (outcome.status === "unanswered") return { ...environmentRefusal(outcome.code, `The ${environment.title} client gave no answer.`), effectApplied: false };
  const answer = outcome.result;
  const result = environment.result(environmentActionReply(answer));
  if (result.view !== undefined) store.accept(session.sessionId, result.view);
  const now = store.latest(session.sessionId) ?? session.view;
  const rendering = views.present(scope, now);
  const succeeded = result.status === "succeeded";
  const statement = environmentNodeStatement({ call, action, shownParams: params, savedParams: environmentSavedParameters(rules, action, params, nodes), consequences });
  return {
    kind: "llm_evidence_tool_execution",
    evidence: {
      view: rendering.text,
      settled: rendering.settled,
      ...(result.data === undefined ? {} : { data: result.data as JsonValue }),
      ...(succeeded ? {} : { ok: false, code: result.error ?? result.status, ...(result.message === undefined ? {} : { message: result.message }) })
    },
    effectApplied: succeeded && statement.effect === "mutate",
    resultCode: succeeded ? `${call.node}.done` : `${call.node}.${result.status}`,
    stateDigests: { before, after: environmentViewDigest(now) },
    ...(answer.failure === undefined ? {} : { failure: answer.failure }),
    draft: { ...statement, proposes: succeeded }
  };
}
