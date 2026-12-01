import type { AutomationStudioFailureRecord } from "@fluxiq/contracts/automation";
import type { Environment } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject, JsonValue } from "../../../core/index.ts";
import { ClientGatewayRequiredCommandContext, type ClientGatewayCommandContext } from "../../../client-gateway/index.ts";
import type { EnvironmentNodeRules } from "../../../runtime/environment-nodes/index.ts";
import type { FluxIQRuntimeCommandStatus } from "../../../runtime/index.ts";
import type { EnvironmentClientPort } from "../client/index.ts";
import type { EnvironmentNames } from "../names/index.ts";
import { environmentActionCommand, resolveEnvironmentSavedTargets } from "../targets/index.ts";
import { environmentActionReply, environmentClientSession, type EnvironmentViewStore } from "../views/index.ts";

/** One saved step's action, as Core's IO output path and its runtime adapter both hand it over. */
export type EnvironmentDispatchRequest = { outputId: string; parameters: JsonObject; commandContext?: ClientGatewayCommandContext | undefined; signal?: AbortSignal | undefined; timeoutMs?: number | undefined };

/** What became of it. `payload` holds the action's `data` only: a view never leaves the environment, since it may carry secret values. */
export type EnvironmentDispatchOutcome = { status: FluxIQRuntimeCommandStatus; commandId?: string; payload: JsonObject; message?: string; error?: string; failure?: AutomationStudioFailureRecord };

/** The dispatcher `createEnvironmentDispatcher` makes. */
export type EnvironmentDispatch = (request: EnvironmentDispatchRequest) => Promise<EnvironmentDispatchOutcome>;

/**
 * Runs a saved step against the environment's client, with no model: the one
 * session that has sent a view, its newest view, every saved target found in it
 * by identity (`resolveEnvironmentSavedTargets`), then `server.execute_action`
 * with the client's refs. Every refusal before the send is a failure record
 * saying nothing was done, so Core's existing recovery takes it from there.
 * Nothing here waits: a view the client has not reported settled is refused as
 * not yet ready, and Core's retries ask again.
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
    const command = environmentActionCommand(request.outputId, resolved.parameters, resolved.ref, request.timeoutMs);
    const outcome = await port.execute(sessionId, command, request.commandContext === undefined ? undefined : { context: request.commandContext, ...(request.signal ? { signal: request.signal } : {}) });
    if (outcome.status === "unanswered") {
      if (request.commandContext !== undefined) await ClientGatewayRequiredCommandContext.stop(request.commandContext, outcome.code);
      return { status: "unknown", payload: {}, error: outcome.code, failure: { category: "ambiguous_or_unknown", code: outcome.code, retryable: false, stage: "dispatch", effect: "ambiguous" } };
    }
    const answer = outcome.result;
    const result = environment.result(environmentActionReply(answer));
    if (result.view !== undefined) store.accept(sessionId, result.view);
    return {
      status: result.status,
      commandId: answer.commandId,
      payload: result.data === undefined ? {} : { data: result.data as JsonValue },
      ...(result.message === undefined ? {} : { message: result.message }),
      ...(result.error === undefined ? {} : { error: result.error }),
      ...(answer.failure === undefined ? {} : { failure: answer.failure })
    };
  };
}

function unacted(category: AutomationStudioFailureRecord["category"], retryable: boolean): Omit<AutomationStudioFailureRecord, "code"> {
  return { category, retryable, stage: "dispatch", effect: "unacted", certainNoEffect: true };
}
