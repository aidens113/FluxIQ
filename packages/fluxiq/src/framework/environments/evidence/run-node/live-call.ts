import { environmentActionNodeParams, type EnvironmentAction, type EnvironmentActionCall, type EnvironmentNode, type EnvironmentNodeAttributeMap, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import { environmentNodeIdentityRecord } from "../../../../runtime/environment-nodes/index.ts";
import type { AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../runtime/llm/index.ts";
import type { AutomationStudioActionConsequence } from "../../../../runtime/action-permission-requests/index.ts";
import { environmentClientHeldValues, screenEnvironmentClientAnswer } from "../../client-text/index.ts";
import { environmentSameIdentity } from "../../dispatch/index.ts";
import { environmentActionDeclaration, environmentCallConsequences, EnvironmentInvalidLastingActError } from "../../permission/index.ts";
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
 * parameters the action's schema refuses, no single client, a node parameter
 * that is not an id, and every node id that is gone, was never shown, is
 * unknown, no longer reads as it was shown, or names a node that does not offer
 * the action. A node that changed is refused with the view as it now stands,
 * never moved to another target. A lasting call (the action's `lasting`,
 * `lastingAct` of this call, or what the model declared) asks Core's permission
 * gate first and does nothing unless permitted; after that wait every target is
 * found again in the client's newest view, and the call is refused if any is
 * gone, is no longer the node permitted, or would now do more than was
 * permitted (its consequences are worked out again from the target found). The
 * client receives its own refs, never an id.
 *
 * The answer carries the view as it now stands, rendered with the run's ids,
 * and the step as the Flow keeps it: the node `<environment>.<action>` with
 * each target as its identity record and the consequences it carries, so the
 * framework writes it into the draft as any library step. What the client's
 * answer says (its message, error, data and failure record) is screened
 * against every view this call saw (`screenEnvironmentClientAnswer`).
 */
export async function runEnvironmentLiveCall(context: EnvironmentCallContext, call: EnvironmentNodeCall, input: EnvironmentNodeCallScope): Promise<AutomationStudioLlmEvidenceToolExecutionResult> {
  const { environment, rules, store, port } = context;
  const action = environment.actions[call.actionName]!;
  const parsed = action.params.safeParse(call.params);
  if (!parsed.success) return environmentRefusal("environment.invalid_params", `The parameters do not fit ${call.node}.`, { issues: parsed.error.issues.map((issue) => `${issue.path.join(".") || "params"}: ${issue.message}`) });
  const params = parsed.data as JsonObject;
  const session = environmentClientSession(environment, store);
  if (!session.ok) return environmentRefusal(session.code, session.message);
  const scope = { projectId: input.projectId, flowId: input.flowId };
  const before = environmentViewDigest(session.view);
  const seen: unknown[] = [session.view];
  const found = resolveTargets(context, scope, action, call, params, session.view);
  if (!found.ok) return found.refusal;
  let nodes = found.nodes;
  let foundIn = session.view;
  const actionCall = callOf(context, call, params, nodes);
  const consequences = consequencesOf(context, actionCall, call);
  if (!consequences.ok) return consequences.refusal;
  const permitted = consequences.consequences;
  if (permitted.length > 0) {
    const verdict = await input.permission(environmentActionDeclaration(environment, actionCall, permitted));
    if (!verdict.permitted) return environmentRefusal("permission_required", `${call.node} needs permission to ${permitted.join(", ")}.`, { missing: [...verdict.missing], ...(verdict.declined ? { declined: true } : {}) });
    // A person may have taken minutes to answer, and the client may have moved on: act only on the targets permitted.
    const after = environmentClientSession(environment, store);
    if (!after.ok) return environmentRefusal(after.code, after.message);
    if (after.sessionId !== session.sessionId) return environmentRefusal("environment.client_changed", `The ${environment.title} client changed while permission was asked. Nothing was done.`);
    if (after.view !== session.view) {
      seen.push(after.view);
      const again = resolveTargets(context, scope, action, call, params, after.view);
      if (!again.ok) return again.refusal;
      for (const [name, node] of Object.entries(nodes)) {
        const now = again.nodes[name];
        if (!now || !environmentSameIdentity(rules, node, now)) return changedRefusal(context, scope, after.view, name, String(params[name]));
      }
      nodes = again.nodes;
      foundIn = after.view;
      // What `lastingAct` says may rest on attributes identity does not compare, so it is asked again of the targets found.
      const now = consequencesOf(context, callOf(context, call, params, nodes), call);
      if (!now.ok) return now.refusal;
      const more = now.consequences.filter((consequence) => !permitted.includes(consequence));
      if (more.length > 0) {
        const rendering = context.views.present(scope, after.view);
        return environmentRefusal("environment.consequences_changed", `${call.node} would now also ${more.join(", ")}, which was not permitted. Nothing was done; here is the ${environment.words.view} as it stands now.`, { view: rendering.text, settled: rendering.settled });
      }
    }
  }
  const refs: JsonObject = { ...params };
  let ref: string | undefined;
  for (const [name, node] of Object.entries(nodes)) {
    refs[name] = node.ref;
    ref ??= node.ref;
  }
  // The view the targets were found in goes with the command, so the run's recording holds it (`../../targets/action-command.ts`).
  const outcome = await port.execute(session.sessionId, environmentActionCommand(call.node, refs, ref, undefined, foundIn));
  if (outcome.status === "unanswered") return { ...environmentRefusal(outcome.code, `The ${environment.title} client gave no answer.`), effectApplied: false };
  const answer = outcome.result;
  const result = environment.result(environmentActionReply(answer));
  if (result.view !== undefined) store.accept(session.sessionId, result.view);
  const now = store.latest(session.sessionId) ?? session.view;
  seen.push(now, answer.payload, result.view);
  const rendering = context.views.present(scope, now);
  const succeeded = result.status === "succeeded";
  const resultCode = succeeded ? `${call.node}.done` : `${call.node}.${result.status}`;
  const statement = environmentNodeStatement({ call, action, shownParams: params, savedParams: environmentSavedParameters(rules, action, params, nodes), consequences: permitted });
  const said = screenEnvironmentClientAnswer({ message: result.message, error: result.error, data: result.data, failure: answer.failure }, environmentClientHeldValues(environment, seen), resultCode);
  return {
    kind: "llm_evidence_tool_execution",
    evidence: {
      view: rendering.text,
      settled: rendering.settled,
      ...(said.data === undefined ? {} : { data: said.data as JsonValue }),
      ...(succeeded ? {} : { ok: false, code: said.error ?? result.status, ...(said.message === undefined ? {} : { message: said.message }) })
    },
    effectApplied: succeeded && statement.effect === "mutate",
    resultCode,
    stateDigests: { before, after: environmentViewDigest(now) },
    ...(said.failure === undefined ? {} : { failure: said.failure }),
    draft: { ...statement, proposes: succeeded }
  };
}

type Targets = { ok: true; nodes: Record<string, EnvironmentNode> } | { ok: false; refusal: AutomationStudioLlmEvidenceToolExecutionResult };

/** Every node parameter's id against `view`. A value that is not an id is refused; a node that changed is refused with `view` shown. */
function resolveTargets(context: EnvironmentCallContext, scope: { projectId: string; flowId: string }, action: EnvironmentAction, call: EnvironmentNodeCall, params: JsonObject, view: EnvironmentView): Targets {
  const nodes: Record<string, EnvironmentNode> = {};
  for (const name of environmentActionNodeParams(action)) {
    const id = params[name];
    if (id === undefined) continue;
    if (typeof id !== "string") return { ok: false, refusal: environmentRefusal("environment.target_unsaved", `Parameter ${name} takes an id shown in the current ${context.environment.words.view}.`, { parameter: name }) };
    const named = context.views.resolve(scope, view, id, call.actionName);
    if (named.ok) {
      nodes[name] = named.node;
      continue;
    }
    if (named.code === "environment.node.changed") return { ok: false, refusal: changedRefusal(context, scope, view, name, id) };
    return { ok: false, refusal: environmentRefusal(named.code, named.message, { parameter: name }) };
  }
  return { ok: true, nodes };
}

/** The call as environment code sees it: each target's non-secret attributes. */
function callOf(context: EnvironmentCallContext, call: EnvironmentNodeCall, params: JsonObject, nodes: Record<string, EnvironmentNode>): EnvironmentActionCall {
  const attributes: Record<string, EnvironmentNodeAttributeMap> = {};
  for (const [name, node] of Object.entries(nodes)) attributes[name] = environmentNodeIdentityRecord(context.rules, node).attributes;
  return { action: call.actionName, params, nodes: attributes };
}

type Consequences = { ok: true; consequences: AutomationStudioActionConsequence[] } | { ok: false; refusal: AutomationStudioLlmEvidenceToolExecutionResult };

/** What the call would lastingly do, or its refusal when an act class is one Core does not know. */
function consequencesOf(context: EnvironmentCallContext, actionCall: EnvironmentActionCall, call: EnvironmentNodeCall): Consequences {
  try {
    return { ok: true, consequences: environmentCallConsequences(context.environment, actionCall, call.declared) };
  } catch (error) {
    if (error instanceof EnvironmentInvalidLastingActError) return { ok: false, refusal: environmentRefusal(error.code, error.message) };
    throw error;
  }
}

/** The refusal of a node that is no longer the one shown under its id, with the view as it now stands, whose ids the model may name next. */
function changedRefusal(context: EnvironmentCallContext, scope: { projectId: string; flowId: string }, view: EnvironmentView, name: string, id: string): AutomationStudioLlmEvidenceToolExecutionResult {
  const rendering = context.views.present(scope, view);
  return environmentRefusal("environment.node.changed", `Node ${id} has changed since it was shown. Nothing was done; here is the ${context.environment.words.view} as it stands now.`, { parameter: name, view: rendering.text, settled: rendering.settled });
}
