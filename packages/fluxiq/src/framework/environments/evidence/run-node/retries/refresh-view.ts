import { environmentNodeIdTree } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../../../core/index.ts";
import { AUTOMATION_STUDIO_DEFAULT_NODE_RETRY_POLICY } from "../../../../../engine/automation/index.ts";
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
 * Actively requests a fresh view from the client at most once per call after waiting on an unsettled view saw no
 * update push, resolving immediately if the store receives a settled view while the bounded probe is in flight.
 */
export async function refreshEnvironmentUnsettledView(
  context: EnvironmentCallContext,
  sessionId: string,
  seen: unknown[],
  signal?: AbortSignal
): Promise<void> {
  if (context.store.latest(sessionId)?.settled || signal?.aborted) return;
  const probe = findViewRefreshProbe(context);
  if (!probe) return;
  // Bound the probe to one default retry window so a slow target never stalls three consecutive 35 s timeouts.
  const probeTimeoutMs = AUTOMATION_STUDIO_DEFAULT_NODE_RETRY_POLICY.backoffMs.reduce((sum, ms) => sum + ms, 0);
  let stopKept: (() => void) | undefined;
  let stopLeft: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  const settledOrClosed = new Promise<{ status: "store_settled" } | { status: "probe_aborted" }>((resolve) => {
    stopKept = context.store.onKept((keptSessionId, view) => {
      if (keptSessionId === sessionId && view.settled) resolve({ status: "store_settled" });
    });
    stopLeft = context.store.onLeft((leftSessionId) => {
      if (leftSessionId === sessionId) resolve({ status: "probe_aborted" });
    });
    timer = setTimeout(() => resolve({ status: "probe_aborted" }), probeTimeoutMs);
    timer.unref?.();
    if (signal) {
      onAbort = () => resolve({ status: "probe_aborted" });
      signal.addEventListener("abort", onAbort, { once: true });
    }
  });
  try {
    const race = await Promise.race([
      context.port.execute(
        sessionId,
        environmentActionCommand(context.names.action(probe.actionName), probe.parameters, undefined, false, probeTimeoutMs)
      ),
      settledOrClosed
    ]);
    if (race.status !== "answered") return;
    const result = context.environment.result(environmentActionReply(race.result));
    if (result.view !== undefined) context.store.accept(sessionId, result.view);
    seen.push(context.store.latest(sessionId), race.result.payload, result.view);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    if (onAbort !== undefined) signal?.removeEventListener("abort", onAbort);
    stopKept?.();
    stopLeft?.();
  }
}
