import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import { isAutomationStudioActionConsequence, type AutomationStudioActionConsequence } from "../../../../runtime/action-permission-requests/index.ts";
import { AUTOMATION_STUDIO_NODE_REPLAY_KEY, AUTOMATION_STUDIO_NODE_REPLAY_RESULT_CODES, type AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../runtime/llm/index.ts";
import { environmentClientHeldValues, screenEnvironmentClientAnswer } from "../../client-text/index.ts";
import { environmentActionDeclaration, environmentCallConsequences, EnvironmentInvalidLastingActError } from "../../permission/index.ts";
import { resolveEnvironmentSavedTargets } from "../../targets/index.ts";
import { environmentClientSession, environmentViewDigest } from "../../views/index.ts";
import type { EnvironmentCallContext } from "../call-context.ts";
import type { EnvironmentNodeCallScope } from "./call-scope.ts";

const CODES = AUTOMATION_STUDIO_NODE_REPLAY_RESULT_CODES;

/**
 * A step of the draft run again by Core's test (`runtime/llm/node-tools/replay/`),
 * through the same `core.run_node` it was taken by. The step carries what the
 * Flow keeps (`ranWith`): each target as its identity record, so it is found
 * in the newest view by identity and run through the environment's no-model
 * dispatch, exactly as the saved Flow runs it.
 *
 * - `step` runs it. Declared consequences Core cannot read, or an act class it
 *   does not know, refuse it (`failed`), as they do a live call. A lasting step
 *   asks the permission gate first, as a live call does, and the dispatch then
 *   acts only on the targets approved (the same client, each target the same
 *   identity) and only if they need no permission beyond what was asked. It
 *   answers `replayed` when the client says it succeeded, and `failed`
 *   otherwise.
 * - `verify` runs nothing: `verified` when every target is found, unambiguous
 *   and offering the action; `failed` with the reason otherwise.
 * - `reset` is refused as `reset_failed`: an environment declares no way to put
 *   its client back, and the environment never states a `from` to reset to.
 *
 * Every answer uses Core's closed replay codes only; why, in the environment's
 * own words, is in the evidence beside it, and what the client said is
 * screened against every view the step saw, as on the live path.
 */
export async function runEnvironmentReplayCall(context: EnvironmentCallContext, input: EnvironmentNodeCallScope): Promise<AutomationStudioLlmEvidenceToolExecutionResult> {
  const { environment, rules, names, store, views, dispatch } = context;
  const kind = input.value[AUTOMATION_STUDIO_NODE_REPLAY_KEY];
  if (kind === "reset") return answer(CODES.resetFailed, { ok: false, code: "environment.reset_unavailable", message: `${environment.title} declares no way to put its client back.` });
  if (kind !== "step" && kind !== "verify") return answer(CODES.failed, { ok: false, code: "environment.replay_unknown", message: "A replay is a reset, a step or a verify." });
  const node = typeof input.value.node === "string" ? input.value.node : "";
  const actionName = names.actionOf(node);
  const action = actionName === undefined ? undefined : environment.actions[actionName];
  if (actionName === undefined || action === undefined) return answer(CODES.failed, { ok: false, code: "environment.node_not_runnable", message: `${node || "That node"} is not a node of ${environment.id}.` });
  const parameters = record(input.value.parameters) ?? {};
  const session = environmentClientSession(environment, store);
  if (!session.ok) return answer(CODES.failed, { ok: false, code: session.code, message: session.message });
  if (!session.view.settled) return answer(CODES.failed, { ok: false, code: "environment.view_not_settled", message: `The ${environment.words.view} has not settled yet.` });
  const resolved = resolveEnvironmentSavedTargets(rules, actionName, action, session.view, parameters);
  if (!resolved.ok) return answer(CODES.failed, { ok: false, code: resolved.code, message: resolved.message, parameter: resolved.parameter });
  if (kind === "verify") return answer(CODES.verified, { ok: true, node, status: "verified" });
  const given = input.value.consequences;
  if (given !== undefined && given !== null && (!Array.isArray(given) || !given.every(isAutomationStudioActionConsequence))) {
    return answer(CODES.failed, { ok: false, code: "environment.consequences_unreadable", message: `The consequences of ${node} must be a list of Core's consequence classes.` });
  }
  const declared: AutomationStudioActionConsequence[] = Array.isArray(given) ? given.filter(isAutomationStudioActionConsequence) : [];
  const call = { action: actionName, params: parameters, nodes: resolved.nodes };
  let consequences: AutomationStudioActionConsequence[];
  try {
    consequences = environmentCallConsequences(environment, call, declared);
  } catch (error) {
    if (error instanceof EnvironmentInvalidLastingActError) return answer(CODES.failed, { ok: false, code: error.code, message: error.message });
    throw error;
  }
  if (consequences.length > 0) {
    const verdict = await input.permission(environmentActionDeclaration(environment, call, consequences));
    if (!verdict.permitted) return answer(CODES.failed, { ok: false, code: "permission_required", message: `${node} needs permission to ${consequences.join(", ")}.`, missing: [...verdict.missing] });
  }
  const before = environmentViewDigest(session.view);
  // The dispatch finds the targets again in the newest view: it acts only on the ones approved here, and only within what was asked.
  const outcome = await dispatch({ outputId: node, parameters, consequences, approved: { sessionId: session.sessionId, targets: resolved.nodes } });
  const now = store.latest(session.sessionId) ?? session.view;
  const rendering = views.present({ projectId: input.projectId, flowId: input.flowId }, now);
  const succeeded = outcome.status === "succeeded";
  const said = screenEnvironmentClientAnswer({ message: outcome.message, error: outcome.error, data: outcome.payload.data, failure: outcome.failure }, environmentClientHeldValues(environment, [session.view, now]), `${node}.${outcome.status}`);
  const evidence: JsonObject = {
    view: rendering.text,
    settled: rendering.settled,
    ...(said.data === undefined ? {} : { data: said.data as JsonValue }),
    ...(succeeded ? {} : { ok: false, code: said.error ?? outcome.status, ...(said.message === undefined ? {} : { message: said.message }) })
  };
  const mutates = !(action.returns === "data" && consequences.length === 0);
  return {
    ...answer(succeeded ? CODES.replayed : CODES.failed, evidence),
    effectApplied: succeeded && mutates,
    stateDigests: { before, after: environmentViewDigest(now) },
    ...(said.failure === undefined ? {} : { failure: said.failure })
  };
}

function answer(resultCode: string, evidence: JsonObject): AutomationStudioLlmEvidenceToolExecutionResult {
  return { kind: "llm_evidence_tool_execution", evidence, effectApplied: false, resultCode };
}

function record(value: JsonValue | undefined): JsonObject | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value : undefined;
}
