import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { environmentOffered } from "../targets/index.ts";
import type { EnvironmentCallContext } from "./call-context.ts";
import type { EnvironmentNamedNode } from "./run-views.ts";

/**
 * A node id the model named as the target of an action, checked against what it
 * was shown and against `view` (`EnvironmentRunViews.resolve`), and then that
 * the action is offered on it: listed by the node, or offered on every shown
 * node by its definition (`environmentOffered`).
 */
export function environmentNamedTarget(context: Pick<EnvironmentCallContext, "environment" | "views">, scope: { projectId: string; flowId: string }, view: EnvironmentView, id: string, actionName: string): EnvironmentNamedNode {
  const action = context.environment.actions[actionName];
  if (action === undefined || !environmentOffered.anywhere(action)) return context.views.resolve(scope, view, id, actionName);
  const named = context.views.resolve(scope, view, id);
  if (!named.ok || environmentOffered.on(actionName, action, view, named.node)) return named;
  return { ok: false, code: "environment.action_not_offered", message: `Node ${id} is not shown any more, so "${actionName}" cannot be run on it.` };
}
