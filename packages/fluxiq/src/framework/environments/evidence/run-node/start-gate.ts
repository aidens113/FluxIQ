import { environmentNodeParamSites, type EnvironmentNodeAttributeMap } from "@fluxiq/contracts/environment-nodes";
import { environmentNodeIdentityRecord } from "../../../../runtime/environment-nodes/index.ts";
import { automationStudioEvidenceBuildScope } from "../../../../runtime/llm/index.ts";
import { environmentStandsAtStart, environmentStartReached, environmentStartRefusal, type EnvironmentCallRefusal } from "../../permission/index.ts";
import { environmentClientSession } from "../../views/index.ts";
import type { EnvironmentCallContext } from "../call-context.ts";
import { environmentNamedTarget } from "../named-target.ts";
import type { EnvironmentNodeCall } from "./call-input.ts";
import type { EnvironmentNodeCallScope } from "./call-scope.ts";

/**
 * A build that was told its start does nothing else until a step of its own
 * went there. It holds only where the definition says when a view is there
 * (`scope.atStart`) and Core says the build still has to go (`startLocation` on
 * the call, absent once a round got past it), never a move Core makes itself.
 */
export const environmentStartGate = Object.freeze({
  /** Why the call must wait, or nothing. A target that does not resolve now is left out: whether it can be acted on is the call's to say. */
  refusal(context: EnvironmentCallContext, call: EnvironmentNodeCall, input: EnvironmentNodeCallScope): EnvironmentCallRefusal | undefined {
    const { environment, rules, views } = context;
    const start = startOf(context, input);
    if (start === undefined || environmentStartReached.is(views, input)) return undefined;
    const session = environmentClientSession(environment, context.store);
    const nodes: Record<string, EnvironmentNodeAttributeMap> = {};
    for (const { path, value } of environmentNodeParamSites(environment.actions[call.actionName]!, call.params)) {
      if (!session.ok || typeof value !== "string") continue;
      const named = environmentNamedTarget(context, { projectId: input.projectId, flowId: input.flowId }, session.view, value, call.actionName);
      if (named.ok) nodes[path] = environmentNodeIdentityRecord(rules, named.node).attributes;
    }
    return environmentStartRefusal(environment, start, { action: call.actionName, params: call.params, nodes }, call.declared);
  },
  /** A call was sent: the build has reached its start when the newest view stands there. */
  ran(context: EnvironmentCallContext, input: EnvironmentNodeCallScope): void {
    const start = startOf(context, input);
    if (start === undefined) return;
    const session = environmentClientSession(context.environment, context.store);
    if (session.ok && environmentStandsAtStart(context.environment, session.view, start)) environmentStartReached.note(context.views, input);
  }
});

function startOf(context: EnvironmentCallContext, input: EnvironmentNodeCallScope): string | undefined {
  return context.environment.scope?.atStart === undefined || automationStudioEvidenceBuildScope()?.move === "core" ? undefined : input.startLocation;
}
