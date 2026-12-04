import type { Environment } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../core/index.ts";
import type { AutomationStudioHostRuntimeBoundary } from "../../../runtime/automation-host/index.ts";
import type { EnvironmentNodeRules } from "../../../runtime/environment-nodes/index.ts";
import type { EnvironmentNames } from "../names/index.ts";
import { environmentClientSession, environmentPassiveViewText, type EnvironmentViewStore } from "../views/index.ts";
import { environmentFlowAction } from "./flow-action/index.ts";
import { environmentPlace, EnvironmentSourcePlaces, returnToEnvironmentSourcePlace } from "./place/index.ts";
import { reacquireEnvironmentTarget } from "./reacquire/index.ts";
import { compareEnvironmentRouteSignatures, environmentRouteEffectHolds, environmentRouteEffectReached, environmentRouteEffectSeen, environmentRouteSignature, environmentRouteState, environmentRouteStatePaths, signEnvironmentRouteEffect } from "./route-state/index.ts";

/**
 * Core's host runtime for a defined environment, so a saved Flow on it is run as
 * on any other: routed by the state it stands in, its stale targets found again
 * from the step that found them, and passed on where a step's effect already
 * stands.
 *
 * Everything is answered from the newest view the run's client sent
 * (`../views/`), so no hook sends the client anything: a re-find's source step
 * is run by Core, and what it brings back arrives as any answer does. Nothing
 * here acts, so no hook can repeat a lasting act.
 *
 * - Route state, signatures and effects: `./route-state/`.
 * - A stale target, by what it is: `./reacquire/`.
 * - Where its source step ran: `./place/`. A capture around each attempt keeps
 *   that, and its snapshot holds the view as a judge may read it: what a model is
 *   shown, screened, with no id, ref, secret or hidden node.
 * - Putting an act back is not among them: an environment declares no way to,
 *   and the environment says so where it is asked (`environment.reset_unavailable`).
 */
export function createEnvironmentHostRuntime(context: { environment: Environment; rules: EnvironmentNodeRules; names: EnvironmentNames; store: EnvironmentViewStore }): AutomationStudioHostRuntimeBoundary {
  const { environment, rules, names, store } = context;
  const places = new EnvironmentSourcePlaces(store);
  let captures = 0;
  const stateNow = (): JsonObject => {
    const session = environmentClientSession(environment, store);
    if (!session.ok) throw new Error(session.message);
    return environmentRouteState(rules, session.view);
  };
  return {
    capabilities: Object.freeze(["action-dispatch", "route-state"]),
    observeRouteState: () => stateNow(),
    routeStatePaths: environmentRouteStatePaths(environment),
    signRouteState: (state) => environmentRouteSignature(state),
    compareRouteSignatures: (recorded, observed) => compareEnvironmentRouteSignatures(recorded, observed),
    signRouteEffect: (before, after) => signEnvironmentRouteEffect(before, after),
    routeEffectHolds: (effect, observed) => environmentRouteEffectHolds(effect, observed),
    routeEffectSeen: (effect, observed) => environmentRouteEffectSeen(effect, observed),
    reachRouteEffect: ({ effect }) => environmentRouteEffectReached(effect, stateNow()),
    captureStateSnapshot: ({ node, attemptId, point }) => {
      if (environmentFlowAction(environment, names, node) === undefined) return { kind: "unavailable", reason: "unsupported_node" };
      const session = environmentClientSession(environment, store);
      if (!session.ok) return { kind: "unavailable", reason: "nothing_observed" };
      captures += 1;
      const capturedAt = Date.now();
      if (point === "before_action") places.keep(node.id, attemptId, environmentPlace(rules, session.sessionId, session.view), capturedAt);
      const stateSnapshotId = `${names.domainId}.state.${captures}`;
      return { stateSnapshotId, stateRef: `${stateSnapshotId}@${attemptId}:${point}`, capturedAt, summary: { view: environmentPassiveViewText(session.view, environment.attributes), settled: session.view.settled } };
    },
    reacquireTarget: (request) => reacquireEnvironmentTarget(context, request),
    returnToSourcePlace: (request) => returnToEnvironmentSourcePlace({ ...context, places }, request)
  };
}
