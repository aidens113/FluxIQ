import type { AutomationStudioFailureRecord } from "@fluxiq/contracts/automation";
import { environmentNodeParamSites, environmentParamsWith, type Environment, type EnvironmentAction, type EnvironmentNodeAttributeMap } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject, JsonValue } from "../../../core/index.ts";
import { ClientGatewayRequiredCommandContext, type ClientGatewayCommandContext } from "../../../client-gateway/index.ts";
import type { AutomationStudioActionConsequence } from "../../../runtime/action-permission-requests/index.ts";
import type { EnvironmentNodeRules } from "../../../runtime/environment-nodes/index.ts";
import { automationStudioFlowDraftHoldsBinding } from "../../../runtime/flow-authoring/draft/index.ts";
import type { FluxIQRuntimeCommandStatus } from "../../../runtime/index.ts";
import type { EnvironmentClientPort } from "../client/index.ts";
import { environmentClientHeldValues, screenEnvironmentClientAnswer } from "../client-text/index.ts";
import { ENVIRONMENT_RECORDS_PATH, environmentDataAccount, environmentOtherData, readEnvironmentData, type EnvironmentDataReading, type EnvironmentReadData } from "../data/index.ts";
import type { EnvironmentNames } from "../names/index.ts";
import { environmentActConsequences, environmentCallConsequences, EnvironmentInvalidLastingActError } from "../permission/index.ts";
import { environmentActionCommand, environmentRowNodeRecord, environmentSavedNode, resolveEnvironmentSavedTargets } from "../targets/index.ts";
import { environmentActionReply, environmentClientSession, type EnvironmentViewStore } from "../views/index.ts";
import { environmentSameIdentity } from "./same-identity.ts";

/**
 * One saved step's action, as Core's IO output path and its runtime adapter both hand it over.
 *
 * - `consequences`: what the step was recorded with (a replayed step's, a saved step's own declaration, or what a person
 *   permitted). The targets found may need no permission beyond it. Absent, it is what the environment says of the targets as the step saved them,
 *   so a target identity lands on may need nothing more than the one the step was saved on. A target a row gave was not
 *   saved, and nobody was asked of it, so a step with one counts only the class its action always has.
 * - `approved`: the client and the targets a person approved after a permission wait. The targets found now must be
 *   those, by identity, or nothing is sent.
 */
export type EnvironmentDispatchRequest = {
  outputId: string;
  parameters: JsonObject;
  commandContext?: ClientGatewayCommandContext | undefined;
  signal?: AbortSignal | undefined;
  timeoutMs?: number | undefined;
  consequences?: readonly AutomationStudioActionConsequence[] | undefined;
  approved?: { sessionId: string; targets: Readonly<Record<string, EnvironmentNodeAttributeMap>> } | undefined;
};

/**
 * What became of it. A view never leaves the environment, since it may carry secret values: `payload` holds the action's
 * `data` only, with a read's rows there whole, as Core holds them, the same rows where its record output saves them from
 * (`ENVIRONMENT_RECORDS_PATH`), and what the read says of itself beside them (`environmentDataAccount`). `read` is that same read, for the caller that shows it to a model.
 */
export type EnvironmentDispatchOutcome = { status: FluxIQRuntimeCommandStatus; commandId?: string; payload: JsonObject; message?: string; error?: string; failure?: AutomationStudioFailureRecord; read?: EnvironmentReadData };

/** The dispatcher `createEnvironmentDispatcher` makes. */
export type EnvironmentDispatch = (request: EnvironmentDispatchRequest) => Promise<EnvironmentDispatchOutcome>;

/**
 * Runs a saved step against the environment's client, with no model: the one
 * session that has sent a view, its newest view, every saved target found in it
 * by identity (`resolveEnvironmentSavedTargets`), then `server.execute_action`
 * with the client's refs. Before anything is sent, what the found targets would
 * lastingly do is worked out through the live path's own function
 * (`environmentCallConsequences`): an act class Core does not know refuses the
 * step, and so does any permission the step's recorded consequences do not
 * cover; a target that is not the one a person approved refuses it too. Every
 * refusal before the send is a failure record saying nothing was done, so
 * Core's existing recovery takes it from there. Nothing here waits: a view the
 * client has not reported settled is refused as not yet ready, and Core's
 * retries ask again. What the client says back is screened before anything
 * may show it to a model (`screenEnvironmentClientAnswer`). What the environment
 * reads as only a person's to get past is failed as that. An action that
 * returns data has it read as rows (`readEnvironmentData`): every row and column
 * whole, secrets and refs dropped, each item a row node Core wrote, which a
 * later step of a repeat acts on. Data this cannot read whole fails the step:
 * rows shaped wrongly, and rows streamed as a capture, which this dispatch has
 * no reader for and would otherwise hand on unread.
 */
export function createEnvironmentDispatcher(input: { environment: Environment; rules: EnvironmentNodeRules; names: EnvironmentNames; store: EnvironmentViewStore; port: EnvironmentClientPort }): EnvironmentDispatch {
  const { environment, rules, names, store, port } = input;
  return async (request) => {
    const refuse = async (code: string, failure: Omit<AutomationStudioFailureRecord, "code">, message: string): Promise<EnvironmentDispatchOutcome> => {
      if (request.commandContext !== undefined) await ClientGatewayRequiredCommandContext.stop(request.commandContext, code);
      return { status: failure.retryable ? "failed" : "rejected", payload: {}, message, error: code, failure: { ...failure, code } };
    };
    const actionName = names.actionOf(request.outputId);
    const action = actionName === undefined ? undefined : environment.actions[actionName];
    if (actionName === undefined || action === undefined) return refuse("environment.unknown_action", unacted("graph_validation_or_unknown_node", false), `${request.outputId} is not an action of ${environment.id}.`);
    const session = environmentClientSession(environment, store);
    if (!session.ok) return refuse(session.code, unacted("blocked_by_capability_or_policy", session.code === "environment.no_client"), session.message);
    const { sessionId, view } = session;
    if (!view.settled) return refuse("environment.view_not_settled", { ...unacted("unexpected_state", true), transient: true }, `The ${environment.words.view} has not settled yet.`);
    const resolved = resolveEnvironmentSavedTargets(rules, actionName, action, view, request.parameters);
    if (!resolved.ok) {
      const category = resolved.code === "environment.target_ambiguous" ? "target_ambiguous" : resolved.code === "environment.target_not_found" ? "target_not_found" : resolved.code === "environment.action_not_offered" ? "unexpected_state" : "graph_validation_or_unknown_node";
      return refuse(resolved.code, { ...unacted(category, resolved.code !== "environment.target_unsaved"), stage: "target_resolution" }, resolved.message);
    }
    if (request.approved !== undefined) {
      if (request.approved.sessionId !== sessionId) return refuse("environment.client_changed", unacted("unexpected_state", false), `The ${environment.title} client changed after the act was approved. Nothing was done.`);
      for (const name of new Set([...Object.keys(request.approved.targets), ...Object.keys(resolved.nodes)])) {
        const approved = request.approved.targets[name];
        const found = resolved.nodes[name];
        if (approved === undefined || found === undefined || !environmentSameIdentity(rules, { attributes: approved }, { attributes: found })) {
          return refuse("environment.node.changed", { ...unacted("unexpected_state", false), stage: "target_resolution" }, `The target of ${name} is no longer the one approved. Nothing was done.`);
        }
      }
    }
    const unbound = unboundParameter(action, request.parameters);
    if (unbound !== undefined) return refuse("environment.parameter_unbound", unacted("graph_validation_or_unknown_node", false), `Parameter ${unbound} of ${request.outputId} is bound to a value the run has not supplied. Nothing was done.`);
    const covered = coveredConsequences(environment, actionName, action, request, resolved.nodes);
    if (!covered.ok) return refuse(covered.code, unacted(covered.code === "environment.invalid_lasting" ? "graph_validation_or_unknown_node" : "blocked_by_capability_or_policy", false), covered.message);
    const command = environmentActionCommand(request.outputId, resolved.parameters, resolved.ref, request.timeoutMs);
    const outcome = await port.execute(sessionId, command, request.commandContext === undefined ? undefined : { context: request.commandContext, ...(request.signal ? { signal: request.signal } : {}) });
    if (outcome.status === "unanswered") {
      if (request.commandContext !== undefined) await ClientGatewayRequiredCommandContext.stop(request.commandContext, outcome.code);
      return { status: "unknown", payload: {}, error: outcome.code, failure: { category: "ambiguous_or_unknown", code: outcome.code, retryable: false, stage: "dispatch", effect: "ambiguous" } };
    }
    const answer = outcome.result;
    const result = environment.result(environmentActionReply(answer));
    if (result.view !== undefined) store.accept(sessionId, result.view);
    const held = environmentClientHeldValues(environment, [view, answer.payload, result.view, store.latest(sessionId)]);
    const code = `${request.outputId}.${result.status}`;
    const said = screenEnvironmentClientAnswer({ message: result.message, error: result.error, failure: answer.failure }, held, code);
    if (result.personNeeded === true) return { status: "failed", commandId: answer.commandId, payload: {}, ...(said.message === undefined ? {} : { message: said.message }), ...(said.error === undefined ? {} : { error: said.error }), failure: personNeeded(said.failure) };
    const reading: EnvironmentDataReading = action.returns === "data" ? readEnvironmentData(environment, rules, result.data) : { status: "other" };
    if (result.status === "succeeded" && (reading.status === "malformed" || reading.status === "capture_needed")) {
      const unread = reading.status === "malformed" ? "environment.data_malformed" : "environment.data_capture_unread";
      const message = reading.status === "malformed" ? `The data ${request.outputId} returned is not readable as rows: ${reading.issues.join("; ")}.` : `The rows ${request.outputId} returned were streamed as a capture, which a step run this way cannot read.`;
      return { status: "failed", commandId: answer.commandId, payload: {}, message, error: unread, failure: { category: "output_not_observed", code: unread, retryable: false, stage: "confirmation" } };
    }
    const read = reading.status === "rows" ? reading.data : undefined;
    const other = reading.status === "other" && result.data !== undefined ? environmentOtherData(rules, result.data, held, code) : undefined;
    return {
      status: result.status,
      commandId: answer.commandId,
      payload: read ? { data: [...read.rows], [ENVIRONMENT_RECORDS_PATH]: [...read.rows], ...environmentDataAccount(environment, read, held) } : other === undefined ? {} : { data: other },
      ...(read ? { read } : {}),
      ...(said.message === undefined ? {} : { message: said.message }),
      ...(said.error === undefined ? {} : { error: said.error }),
      ...(said.failure === undefined ? {} : { failure: said.failure })
    };
  };
}

type Covered = { ok: true } | { ok: false; code: "environment.invalid_lasting" | "environment.permission_not_recorded"; message: string };

/**
 * Whether what the found targets would lastingly do is covered by what the step was recorded with. Both sides are
 * worked out by `environmentCallConsequences`, so an unknown act class refuses here as it does on the live path.
 */
function coveredConsequences(environment: Environment, actionName: string, action: EnvironmentAction, request: EnvironmentDispatchRequest, found: Record<string, EnvironmentNodeAttributeMap>): Covered {
  try {
    const needed = environmentCallConsequences(environment, { action: actionName, params: request.parameters, nodes: found }, []);
    const recorded = request.consequences ?? recordedConsequences(environment, actionName, action, request.parameters);
    const missing = needed.filter((consequence) => !recorded.includes(consequence));
    if (missing.length === 0) return { ok: true };
    return { ok: false, code: "environment.permission_not_recorded", message: `${request.outputId} would ${missing.join(", ")} on the target found, which the step was not recorded with. Nothing was done.` };
  } catch (error) {
    if (error instanceof EnvironmentInvalidLastingActError) return { ok: false, code: error.code, message: error.message };
    throw error;
  }
}

/**
 * What the step was saved as doing, by its own targets. With a target a row gave, nothing of the call was looked at when
 * it was saved, so only the class the action always has counts: `lastingAct` is asked of the node found, and what it
 * says there must have been recorded with the step.
 */
function recordedConsequences(environment: Environment, actionName: string, action: EnvironmentAction, parameters: JsonObject): AutomationStudioActionConsequence[] {
  const sites = environmentNodeParamSites(action, parameters);
  if (sites.some(({ value }) => environmentRowNodeRecord(value) !== undefined)) return environmentActConsequences(action.lasting === undefined ? [] : [action.lasting]);
  const nodes: Record<string, EnvironmentNodeAttributeMap> = {};
  for (const { path, value } of sites) {
    const saved = environmentSavedNode(value);
    if (saved) nodes[path] = saved.attributes;
  }
  return environmentCallConsequences(environment, { action: actionName, params: parameters, nodes }, []);
}

/**
 * A parameter that still holds a binding rather than a value, at any depth: the run was to supply it (a value recorded
 * as withheld, typed into a secret target, is one) and did not. It is never sent as it stands.
 */
function unboundParameter(action: EnvironmentAction, parameters: JsonObject): string | undefined {
  // Every target is resolved by now; an identity record holds no binding.
  const values = environmentParamsWith(parameters, Object.fromEntries(environmentNodeParamSites(action, parameters).map(({ path }) => [path, undefined])));
  return Object.keys(values).find((name) => automationStudioFlowDraftHoldsBinding(values[name]));
}

/** What the environment read as only a person's to get past, as Core's paths take it to the person: the client's own record where it is one, else one that keeps what it said of the act. */
function personNeeded(said: AutomationStudioFailureRecord | undefined): AutomationStudioFailureRecord {
  if (said?.category === "user_intervention_required") return said;
  return { category: "user_intervention_required", code: said?.code ?? "environment.person_needed", retryable: false, ...(said?.effect === undefined ? {} : { effect: said.effect }) };
}

function unacted(category: AutomationStudioFailureRecord["category"], retryable: boolean): Omit<AutomationStudioFailureRecord, "code"> {
  // `certainNoEffect` belongs on a retryable record only: a record with both is refused whole where it is read, and its cause lost.
  return { category, retryable, stage: "dispatch", effect: "unacted", ...(retryable ? { certainNoEffect: true as const } : {}) };
}
