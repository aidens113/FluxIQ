import type { AutomationStudioFailureRecord } from "@fluxiq/contracts/automation";
import { environmentNodeParamSites, type Environment, type EnvironmentAction, type EnvironmentNodeAttributeMap } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../core/index.ts";
import { ClientGatewayRequiredCommandContext, type ClientGatewayCommandContext } from "../../../client-gateway/index.ts";
import type { AutomationStudioActionConsequence } from "../../../runtime/action-permission-requests/index.ts";
import type { EnvironmentNodeRules } from "../../../runtime/environment-nodes/index.ts";
import type { FluxIQRuntimeCommandStatus } from "../../../runtime/index.ts";
import { automationStudioRunOverrides } from "../../../runtime/run-overrides/index.ts";
import { automationStudioExplicitSetting } from "../../../runtime/run-settings/index.ts";
import { environmentPersonFailure, environmentUncertainFailure, readEnvironmentCallOutcome, type EnvironmentCallDid } from "../call-outcome/index.ts";
import type { EnvironmentClientPort } from "../client/index.ts";
import { environmentClientHeldValues, environmentGivenSecrets, screenEnvironmentClientAnswer } from "../client-text/index.ts";
import { ENVIRONMENT_RECORDS_PATH, environmentDataAccount, environmentOtherData, environmentParametersWithoutRecordOutput, readEnvironmentAnswerData, type EnvironmentAnswerReading, type EnvironmentDataCapture, type EnvironmentDataCaptures, type EnvironmentReadData } from "../data/index.ts";
import type { EnvironmentNames } from "../names/index.ts";
import { environmentActConsequences, environmentCallConsequences, EnvironmentInvalidLastingActError } from "../permission/index.ts";
import { environmentActionCommand, environmentAllowsUnsettled, environmentRowNodeRecord, environmentSavedNode, resolveEnvironmentSavedTargets } from "../targets/index.ts";
import { environmentActionReply, environmentClientSession, type EnvironmentViewStore } from "../views/index.ts";
import { environmentDispatchProject } from "./dispatch-project.ts";
import { environmentSameIdentity } from "./same-identity.ts";
import { environmentUnfitCall } from "./unfit-call.ts";

/**
 * One saved step's action, as Core's IO output path and its runtime adapter both hand it over.
 *
 * - `consequences`: what the step was recorded with (a replayed step's, a saved step's own declaration, or what a person
 *   permitted). The targets found may need no permission beyond it. Absent, it is what the environment says of the targets as the step saved them,
 *   so a target identity lands on may need nothing more than the one the step was saved on. A target a row gave was not
 *   saved, and nobody was asked of it, so a step with one counts only the class its action always has. What cannot be read
 *   (`unreadable`) is refused, as a live call's is.
 * - `approved`: the client and the targets a person approved after a permission wait. The targets found now must be
 *   those, by identity, or nothing is sent.
 * - `projectId`: the project whose captures a client's streamed rows are read back from, where the caller knows it
 *   (`environmentDispatchProject`).
 */
export type EnvironmentDispatchRequest = {
  outputId: string;
  parameters: JsonObject;
  commandContext?: ClientGatewayCommandContext | undefined;
  signal?: AbortSignal | undefined;
  timeoutMs?: number | undefined;
  consequences?: readonly AutomationStudioActionConsequence[] | "unreadable" | undefined;
  approved?: { sessionId: string; targets: Readonly<Record<string, EnvironmentNodeAttributeMap>> } | undefined;
  projectId?: string | undefined;
};

/**
 * What became of it. A view never leaves the environment, since it may carry secret values: `payload` holds the action's
 * `data` only, with a read's rows there whole, as Core holds them, the same rows where its record output saves them from
 * (`ENVIRONMENT_RECORDS_PATH`), and what the read says of itself beside them (`environmentDataAccount`). `read` is that same read, for the caller that shows it to a model,
 * and `capture` the capture its rows were streamed to, when they were, which keeps them already.
 * `did` is what a step that was handed to the client did (`../call-outcome/`), absent for one refused before that; `lost` says its answer is missing.
 */
export type EnvironmentDispatchOutcome = { status: FluxIQRuntimeCommandStatus; commandId?: string; payload: JsonObject; message?: string; error?: string; failure?: AutomationStudioFailureRecord; read?: EnvironmentReadData; capture?: EnvironmentDataCapture; did?: EnvironmentCallDid; lost?: true };

/** The dispatcher `createEnvironmentDispatcher` makes. */
export type EnvironmentDispatch = (request: EnvironmentDispatchRequest) => Promise<EnvironmentDispatchOutcome>;

/**
 * Runs a saved step against the environment's client, with no model: the one
 * session that has sent a view, its newest view, every saved target found in it
 * by identity (`resolveEnvironmentSavedTargets`), then `server.execute_action`
 * with the client's refs. Before anything is sent, what the found targets would
 * lastingly do is worked out through the live path's own function
 * (`environmentCallConsequences`): an act class Core does not know refuses the
 * step, declared or the environment's, and so does any permission the step's
 * recorded consequences do not cover, and a call a live one could not be made as
 * (`environmentUnfitCall`); a target that is not the one a person approved
 * refuses it too. Every
 * refusal before the send is a failure record saying nothing was done, so
 * Core's existing recovery takes it from there. Nothing here waits: a view the
 * client has not reported settled is refused as not yet ready, and Core's
 * retries ask again. What the client says back is screened for its secrets before
 * anything reads it (`screenEnvironmentClientAnswer`); what it captured is handed
 * on as it was answered. What the environment
 * reads as only a person's to get past is failed as that. An action that
 * returns data has it read as rows (`readEnvironmentAnswerData`, as a live call's
 * is): every row and column whole, secrets and refs dropped, each item a row node
 * Core wrote, which a later step of a repeat acts on. Rows the client streamed are
 * read back through `captures` and handed on as any others. Data this cannot read
 * whole fails the step: rows shaped wrongly, and a capture nobody can read back.
 * What a step sent did is read
 * in one place (`readEnvironmentCallOutcome`): a lasting one fails as having done
 * nothing only where that is known, and one whose data cannot be read was still
 * done, so its failure is the read's and never says nothing was done.
 */
export function createEnvironmentDispatcher(input: { environment: Environment; rules: EnvironmentNodeRules; names: EnvironmentNames; store: EnvironmentViewStore; port: EnvironmentClientPort; captures?: EnvironmentDataCaptures | undefined }): EnvironmentDispatch {
  const { environment, rules, names, store, port, captures } = input;
  return async (request) => {
    const refuse = async (code: string, failure: Omit<AutomationStudioFailureRecord, "code">, message: string): Promise<EnvironmentDispatchOutcome> => {
      if (request.commandContext !== undefined) await ClientGatewayRequiredCommandContext.stop(request.commandContext, code);
      return { status: failure.retryable ? "failed" : "rejected", payload: {}, message, error: code, failure: { ...failure, code } };
    };
    const actionName = names.actionOf(request.outputId);
    const action = actionName === undefined ? undefined : environment.actions[actionName];
    if (actionName === undefined || action === undefined) return refuse("environment.unknown_action", unacted("graph_validation_or_unknown_node", false), `${request.outputId} is not an action of ${environment.id}.`);
    const declared = request.consequences;
    if (declared === "unreadable") return refuse("environment.consequences_unreadable", unacted("graph_validation_or_unknown_node", false), `What ${request.outputId} was saved as lastingly doing cannot be read as Core's consequence classes. Nothing was done.`);
    const session = environmentClientSession(environment, store);
    if (!session.ok) {
      // `blocked_by_capability_or_policy` is non-retryable in `parseRuntimeFailureRecord` (`certainNoEffect` + `retryable` would otherwise be rejected whole).
      // A missing client is a transient state whose dispatch can safely retry or park without poisoning the act as `may_have_landed`.
      const failure: Omit<AutomationStudioFailureRecord, "code"> = session.code === "environment.no_client" ? { ...unacted("unexpected_state", true), transient: true } : unacted("blocked_by_capability_or_policy", false);
      return refuse(session.code, failure, session.message);
    }
    const { sessionId, view } = session;
    if (!view.settled && !environmentAllowsUnsettled(actionName, action)) return refuse("environment.view_not_settled", { ...unacted("unexpected_state", true), transient: true }, `The ${environment.words.view} has not settled yet.`);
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
    const unfit = environmentUnfitCall(environment, actionName, request.parameters, declared === undefined ? undefined : { declared });
    if (unfit !== undefined) return refuse(unfit.code, unacted("graph_validation_or_unknown_node", false), unfit.message);
    const covered = coveredConsequences(environment, actionName, action, request, declared, resolved.nodes);
    if (!covered.ok) return refuse(covered.code, unacted(covered.code === "environment.invalid_lasting" ? "graph_validation_or_unknown_node" : "blocked_by_capability_or_policy", false), covered.message);
    const { consequences } = covered;
    const lasting = consequences.length > 0;
    const timeoutMs = request.timeoutMs ?? action.timeoutMs ?? (automationStudioExplicitSetting<number>("deadlines.actionTimeoutMs") ?? automationStudioRunOverrides()?.deadlines?.actionTimeoutMs);
    const command = environmentActionCommand(request.outputId, resolved.parameters, resolved.ref, lasting, timeoutMs);
    const outcome = await port.execute(sessionId, command, request.commandContext === undefined ? undefined : { context: request.commandContext, ...(request.signal ? { signal: request.signal } : {}) });
    if (outcome.status !== "answered") {
      const { did, lost, failure } = readEnvironmentCallOutcome(request.outputId, { consequences, outcome });
      // Core's ledger already holds one it refused before sending as that; one it never took, and one sent with no answer, stops its command.
      if ((outcome.status === "unanswered" || outcome.unclaimed === true) && request.commandContext !== undefined) await ClientGatewayRequiredCommandContext.stop(request.commandContext, outcome.code);
      const message = outcome.status === "refused_unsent" ? `${request.outputId} was not sent to the ${environment.title} client. Nothing was done.` : `The ${environment.title} client gave no answer to ${request.outputId}.`;
      return { status: lost ? "unknown" : "failed", payload: {}, message, error: outcome.code, did, ...(lost ? { lost } : {}), ...(failure === undefined ? {} : { failure }) };
    }
    const answer = outcome.result;
    const result = environment.result(environmentActionReply(answer));
    if (result.view !== undefined) store.accept(sessionId, result.view);
    const held = environmentClientHeldValues([view, answer.payload, result.view, store.latest(sessionId)], environmentGivenSecrets(action, environmentParametersWithoutRecordOutput(action, resolved.parameters), view));
    const code = `${request.outputId}.${result.status}`;
    const said = screenEnvironmentClientAnswer({ message: result.message, error: result.error, failure: answer.failure }, held, code);
    const { did, lost, failure: unmade } = readEnvironmentCallOutcome(request.outputId, { consequences, outcome, result });
    if (result.personNeeded === true || said.failure?.category === "user_intervention_required") return { status: "failed", commandId: answer.commandId, payload: {}, ...(said.message === undefined ? {} : { message: said.message }), ...(said.error === undefined ? {} : { error: said.error }), failure: environmentPersonFailure(said.failure, did, lasting), did };
    // A lost answer is not known whether the call can last or not, whatever record its client put beside it: its caller settles it by looking.
    const failure = lost || (lasting && did === "unknown") ? environmentUncertainFailure(said.failure ?? unmade) : did === "acted" ? said.failure : said.failure ?? unmade;
    const reading: EnvironmentAnswerReading = action.returns === "data"
      ? await readEnvironmentAnswerData({ environment, rules, captures }, { node: request.outputId, payload: answer.payload, data: result.data }, { projectId: () => environmentDispatchProject(request), signal: request.signal })
      : { status: "other" };
    if (result.status === "succeeded" && reading.status === "unread") {
      return { status: "failed", commandId: answer.commandId, payload: {}, message: reading.message, error: reading.code, failure: { category: "output_not_observed", code: reading.code, retryable: false, stage: "confirmation" }, did };
    }
    const read = reading.status === "rows" ? reading.data : undefined;
    const other = reading.status === "other" && result.data !== undefined ? environmentOtherData(rules, result.data) : undefined;
    return {
      status: result.status,
      commandId: answer.commandId,
      did,
      ...(lost ? { lost } : {}),
      payload: read ? { data: [...read.rows], [ENVIRONMENT_RECORDS_PATH]: [...read.rows], ...environmentDataAccount(environment, read) } : other === undefined ? {} : { data: other },
      ...(read ? { read } : {}),
      ...(reading.status === "rows" && reading.capture !== undefined ? { capture: reading.capture } : {}),
      ...(said.message === undefined ? {} : { message: said.message }),
      ...(said.error === undefined ? {} : { error: said.error }),
      ...(failure === undefined ? {} : { failure })
    };
  };
}

type Covered = { ok: true; consequences: readonly AutomationStudioActionConsequence[] } | { ok: false; code: "environment.invalid_lasting" | "environment.permission_not_recorded"; message: string };

/**
 * Whether what the found targets would lastingly do is covered by what the step was recorded with, which is then what the call is gated on. Both sides are
 * worked out by `environmentCallConsequences`, so an unknown act class refuses here as it does on the live path.
 */
function coveredConsequences(environment: Environment, actionName: string, action: EnvironmentAction, request: EnvironmentDispatchRequest, declared: readonly AutomationStudioActionConsequence[] | undefined, found: Record<string, EnvironmentNodeAttributeMap>): Covered {
  try {
    const needed = environmentCallConsequences(environment, { action: actionName, params: request.parameters, nodes: found }, []);
    const recorded = declared ?? recordedConsequences(environment, actionName, action, request.parameters);
    const missing = needed.filter((consequence) => !recorded.includes(consequence));
    if (missing.length === 0) return { ok: true, consequences: recorded };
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

function unacted(category: AutomationStudioFailureRecord["category"], retryable: boolean): Omit<AutomationStudioFailureRecord, "code"> {
  // `certainNoEffect` belongs on a retryable record only: a record with both is refused whole where it is read, and its cause lost.
  return { category, retryable, stage: "dispatch", effect: "unacted", ...(retryable ? { certainNoEffect: true as const } : {}) };
}
