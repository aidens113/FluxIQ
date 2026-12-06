import { environmentNodeIdTree } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../../../core/index.ts";
import { environmentActionCommand, environmentAllowsUnsettled } from "../../../targets/index.ts";
import { environmentActionReply } from "../../../views/index.ts";
import type { EnvironmentCallContext } from "../../call-context.ts";

/**
 * Finds a non-mutating, unsettled-allowed action without node parameters and synthesizes valid probe arguments
 * so Core can ask a client whose view remained unsettled after waiting for a fresh view snapshot.
 */
function findViewRefreshProbe(context: EnvironmentCallContext): { actionName: string; parameters: JsonObject } | undefined {
  const candidates = Object.entries(context.environment.actions).filter(
    ([name, action]) =>
      environmentAllowsUnsettled(name, action)
      && action.lasting === undefined
      && action.consequences === undefined
      && action.returns !== "data"
      && environmentNodeIdTree(action.params) === undefined
  );

  for (const [actionName, action] of candidates) {
    const empty = action.params.safeParse({});
    if (empty.success) return { actionName, parameters: empty.data as JsonObject };
  }

  for (const [actionName, action] of candidates) {
    const shape = (action.params as { shape?: Record<string, { isOptional?: () => boolean; safeParse: (v: unknown) => { success: boolean } }> }).shape;
    if (!shape) continue;
    const raw: Record<string, unknown> = {};
    let valid = true;
    for (const [key, field] of Object.entries(shape)) {
      if (field.isOptional?.()) {
        if (/timeout/iu.test(key)) {
          if (field.safeParse(1).success) raw[key] = 1;
          else if (field.safeParse(100).success) raw[key] = 100;
        }
        continue;
      }
      if (field.safeParse(".").success) raw[key] = ".";
      else if (field.safeParse(1).success) raw[key] = 1;
      else if (field.safeParse(100).success) raw[key] = 100;
      else {
        valid = false;
        break;
      }
    }
    if (!valid) continue;
    const parsed = action.params.safeParse(raw);
    if (parsed.success) return { actionName, parameters: parsed.data as JsonObject };
  }

  return undefined;
}

/**
 * Actively requests a fresh view from the client after waiting on an unsettled view saw no update push.
 */
export async function refreshEnvironmentUnsettledView(
  context: EnvironmentCallContext,
  sessionId: string,
  seen: unknown[]
): Promise<void> {
  const probe = findViewRefreshProbe(context);
  if (!probe) return;
  const outcome = await context.port.execute(
    sessionId,
    environmentActionCommand(context.names.action(probe.actionName), probe.parameters, undefined, false)
  );
  if (outcome.status !== "answered") return;
  const result = context.environment.result(environmentActionReply(outcome.result));
  if (result.view !== undefined) context.store.accept(sessionId, result.view);
  seen.push(context.store.latest(sessionId), outcome.result.payload, result.view);
}
