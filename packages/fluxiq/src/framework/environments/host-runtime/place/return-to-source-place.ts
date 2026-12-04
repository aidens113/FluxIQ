import type { Environment, EnvironmentNodeAttributeMap } from "@fluxiq/contracts/environment-nodes";
import type { AutomationStudioSourcePlaceAnswer, AutomationStudioSourcePlaceRequest } from "../../../../runtime/automation-host/contracts/index.ts";
import { automationStudioNodeRouteSignatures } from "../../../../runtime/automation-host/route-state/index.ts";
import type { EnvironmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import type { EnvironmentNames } from "../../names/index.ts";
import { environmentCallConsequences, EnvironmentInvalidLastingActError } from "../../permission/index.ts";
import { resolveEnvironmentSavedTargets } from "../../targets/index.ts";
import { environmentClientSession, type EnvironmentViewStore } from "../../views/index.ts";
import { environmentFlowAction, type EnvironmentFlowAction } from "../flow-action/index.ts";
import { compareEnvironmentRouteSignatures } from "../route-state/index.ts";
import { environmentPlace } from "./place.ts";
import { sameEnvironmentPlace } from "./same-place.ts";
import type { EnvironmentSourcePlaces } from "./source-places.ts";

/**
 * Whether a source step's read may be run again where the run now stands. An
 * environment declares no way to go to a place, so nothing is moved here: the
 * return is the read itself, run again, and it is run only where its answer is
 * of the list the source read. `unavailable`, never a guess, otherwise: a read
 * of another view would give other rows, and every item would look gone.
 *
 * - Its client is connected and its view settled, and the read does nothing
 *   lasting.
 * - Every node the source reads is found in the view, by identity.
 * - The view is where the source ran: where this run's own attempt of it stood
 *   (`EnvironmentSourcePlaces`), else the place the Flow recorded for it. With
 *   the place kept nowhere, finding its nodes is all there is to go on.
 */
export function returnToEnvironmentSourcePlace(context: { environment: Environment; rules: EnvironmentNodeRules; names: EnvironmentNames; store: EnvironmentViewStore; places: EnvironmentSourcePlaces }, request: AutomationStudioSourcePlaceRequest): AutomationStudioSourcePlaceAnswer {
  const { environment, rules, names, store, places } = context;
  const { source, sourceAttempt } = request;
  const read = environmentFlowAction(environment, names, source);
  if (read === undefined || read.action.returns !== "data") return "unavailable";
  const session = environmentClientSession(environment, store);
  if (!session.ok || !session.view.settled) return "unavailable";
  const found = resolveEnvironmentSavedTargets(rules, read.name, read.action, session.view, read.parameters);
  if (!found.ok || doesSomethingLasting(environment, read, found.nodes)) return "unavailable";
  const now = environmentPlace(rules, session.sessionId, session.view);
  const stood = sourceAttempt === undefined ? undefined : places.of(source.id, sourceAttempt.attemptId, sourceAttempt.startedAt, session.sessionId);
  if (stood !== undefined) return sameEnvironmentPlace(stood, now) ? "same_place" : "unavailable";
  const recorded = automationStudioNodeRouteSignatures(source).before;
  return recorded === undefined || compareEnvironmentRouteSignatures(recorded, now.signature).matches ? "same_place" : "unavailable";
}

/** Whether the read, on the nodes found, would do something lasting; an act class Core does not know answers yes. */
function doesSomethingLasting(environment: Environment, read: EnvironmentFlowAction, nodes: Record<string, EnvironmentNodeAttributeMap>): boolean {
  try {
    return environmentCallConsequences(environment, { action: read.name, params: read.parameters, nodes }, []).length > 0;
  } catch (error) {
    if (error instanceof EnvironmentInvalidLastingActError) return true;
    throw error;
  }
}
