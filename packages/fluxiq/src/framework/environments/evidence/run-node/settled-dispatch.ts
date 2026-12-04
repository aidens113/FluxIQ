import { environmentNodeParamSites, type Environment, type EnvironmentNodeAttributeMap } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import { environmentCallRunning, environmentLostReadFailure, environmentNotLandedFailure, environmentUncertainFailure } from "../../call-outcome/index.ts";
import type { EnvironmentDispatch, EnvironmentDispatchOutcome, EnvironmentDispatchRequest } from "../../dispatch/index.ts";
import type { EnvironmentNames } from "../../names/index.ts";
import { environmentCallConsequences, EnvironmentInvalidLastingActError } from "../../permission/index.ts";
import { environmentSavedNode, resolveEnvironmentSavedTargets } from "../../targets/index.ts";
import { environmentClientSession, type EnvironmentViewStore } from "../../views/index.ts";
import { environmentActLanded, EnvironmentSelfChanges, type EnvironmentMadeAct } from "./effect/index.ts";

/** What a step of a saved Flow is settled with. */
export type EnvironmentSettledDispatchContext = { environment: Environment; rules: EnvironmentNodeRules; names: EnvironmentNames; store: EnvironmentViewStore; dispatch: EnvironmentDispatch };

/**
 * The dispatch a saved Flow's steps run through (the IO output and the runtime
 * adapter, live and in the offline engine): the dispatcher, and what became of a
 * step whose answer was lost, by the same look a live call and a replayed step
 * take (`environmentActLanded`). A step the look shows done is done; one it shows
 * did nothing fails as that, and the run's own retry makes it again; any other is
 * not known, and is not made again. A lost read is made again, with no look.
 *
 * A step of a run that keeps a command ledger is not settled here: its ledger has
 * already recorded the command as unknown, and its run has stopped.
 */
export function settledEnvironmentDispatch(context: EnvironmentSettledDispatchContext): EnvironmentDispatch {
  const { environment, rules, names, store, dispatch } = context;
  return async (request) => {
    if (request.commandContext !== undefined) return await dispatch(request);
    const act = madeAct(context, request);
    const over = act === undefined ? undefined : EnvironmentSelfChanges.of(store, rules).acting(act.sessionId);
    try {
      const outcome = await dispatch(request);
      if (outcome.lost !== true) return outcome;
      const action = environment.actions[names.actionOf(request.outputId) ?? ""];
      if (action?.returns === "data" && act?.lasting === false) return { ...outcome, failure: environmentLostReadFailure(outcome.failure) };
      const became = act === undefined ? "unknown" : await environmentActLanded(context, environmentCallRunning(outcome.failure) ? { ...act, running: true } : act, request.signal);
      if (became === "landed") return landed(outcome);
      if (became === "not_landed") return { ...outcome, status: "failed", did: "nothing", failure: environmentNotLandedFailure(outcome.failure) };
      return { ...outcome, failure: environmentUncertainFailure(outcome.failure) };
    } finally {
      if (act !== undefined) over?.(store.latest(act.sessionId));
    }
  };
}

/** A step whose answer did not come, and which the view shows was done. */
function landed(outcome: EnvironmentDispatchOutcome): EnvironmentDispatchOutcome {
  const { failure: _failure, error: _error, message: _message, ...kept } = outcome;
  return { ...kept, status: "succeeded", did: "acted" };
}

/** The act this step is, in the view it is made in; none where it cannot be made, which the dispatcher says. */
function madeAct({ environment, rules, names, store }: EnvironmentSettledDispatchContext, request: EnvironmentDispatchRequest): EnvironmentMadeAct | undefined {
  const name = names.actionOf(request.outputId);
  const action = name === undefined ? undefined : environment.actions[name];
  const session = environmentClientSession(environment, store);
  if (name === undefined || action === undefined || !session.ok) return undefined;
  const found = resolveEnvironmentSavedTargets(rules, name, action, session.view, request.parameters);
  if (!found.ok) return undefined;
  const saved: Record<string, EnvironmentNodeAttributeMap> = {};
  for (const { path, value } of environmentNodeParamSites(action, request.parameters)) saved[path] = environmentSavedNode(value)?.attributes ?? found.nodes[path] ?? {};
  // What it was recorded as, and what the environment says of it as saved and as found: a step any of them calls lasting is judged as one.
  const lasting = action.lasting !== undefined || request.consequences === "unreadable" || (request.consequences?.length ?? 0) > 0
    || [saved, found.nodes].some((nodes) => lasts(environment, name, request, nodes));
  return { sessionId: session.sessionId, before: session.view, targets: found.nodes, lasting };
}

function lasts(environment: Environment, action: string, request: EnvironmentDispatchRequest, nodes: Record<string, EnvironmentNodeAttributeMap>): boolean {
  try {
    return environmentCallConsequences(environment, { action, params: request.parameters, nodes }, []).length > 0;
  } catch (error) {
    if (error instanceof EnvironmentInvalidLastingActError) return true;
    throw error;
  }
}
