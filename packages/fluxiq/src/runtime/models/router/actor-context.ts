// Request-scoped authenticated actor propagation for Core's built-in MeritRouter engine.
// Lets server-side router operations (probe-key, probe-endpoints, discover-models, symbolic hybrid
// teacher/goal-compiler calls) authorize Secret Key release under the real authenticated caller
// without fabricating synthetic sessions or bypassing IAM.

import { AsyncLocalStorage } from "node:async_hooks";

export type ModelRouterActor = {
  readonly userId: string;
  readonly sessionId: string;
};

const routerActorStorage = new AsyncLocalStorage<ModelRouterActor>();

/** Runs `fn` with `actor` bound as the active authenticated caller for ModelRouter key release. */
export function runWithModelRouterActor<T>(
  actor: ModelRouterActor | null | undefined,
  fn: () => T
): T {
  if (!actor || !actor.userId || !actor.sessionId) return fn();
  return routerActorStorage.run({ userId: actor.userId, sessionId: actor.sessionId }, fn);
}

/** Returns the active authenticated actor bound to the current async call chain, if any. */
export function currentModelRouterActor(): ModelRouterActor | undefined {
  return routerActorStorage.getStore();
}
