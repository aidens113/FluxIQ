import { environmentNodeIdTree } from "@fluxiq/contracts/environment-nodes";
import { COMMAND_ANSWER_MARGIN_MS, resolveClientGatewayConfig } from "../../../../../client-gateway/index.ts";
import type { JsonObject } from "../../../../../core/index.ts";
import type { EnvironmentClientPort } from "../../../client/index.ts";
import { environmentActionCommand, environmentAllowsUnsettled } from "../../../targets/index.ts";
import { environmentActionReply } from "../../../views/index.ts";
import type { EnvironmentCallContext } from "../../call-context.ts";

/** Default gateway command window used when probing an unsettled client for a fresh view. */
export const VIEW_REFRESH_PROBE_TIMEOUT_MS = resolveClientGatewayConfig().commandTimeoutMs;

type ProbeResult =
  | { status: "answered"; payload: JsonObject | undefined; view: unknown; apply(): ReturnType<EnvironmentCallContext["store"]["latest"]> }
  | { status: "probe_aborted" };

type ActiveProbe = {
  promise: Promise<ProbeResult>;
  waiters: number;
};

const inFlightViewRefreshProbes = new WeakMap<EnvironmentClientPort, Map<string, ActiveProbe>>();

function portProbes(port: EnvironmentClientPort): Map<string, ActiveProbe> {
  let bySession = inFlightViewRefreshProbes.get(port);
  if (!bySession) {
    bySession = new Map();
    inFlightViewRefreshProbes.set(port, bySession);
  }
  return bySession;
}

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

function startViewRefreshProbe(
  context: EnvironmentCallContext,
  sessionId: string,
  probe: { actionName: string; parameters: JsonObject },
  inFlight: Map<string, ActiveProbe>
): ActiveProbe {
  const command = environmentActionCommand(
    context.names.action(probe.actionName),
    probe.parameters,
    undefined,
    false,
    VIEW_REFRESH_PROBE_TIMEOUT_MS
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopLeft: (() => void) | undefined;
  const entry: ActiveProbe = { promise: undefined as unknown as Promise<ProbeResult>, waiters: 0 };
  const maxWaitMs = VIEW_REFRESH_PROBE_TIMEOUT_MS + COMMAND_ANSWER_MARGIN_MS;
  const abandoned = new Promise<ProbeResult>((resolve) => {
    stopLeft = context.store.onLeft((leftSessionId) => {
      if (leftSessionId === sessionId) resolve({ status: "probe_aborted" });
    });
    // Backstop beyond gateway's own command window + answer margin so large captures complete naturally instead of aborting prematurely.
    timer = setTimeout(() => resolve({ status: "probe_aborted" }), maxWaitMs);
    timer.unref?.();
  });
  const executed: Promise<ProbeResult> = context.port.execute(sessionId, command).then((outcome) => {
    if (outcome.status !== "answered") return { status: "probe_aborted" as const };
    const result = context.environment.result(environmentActionReply(outcome.result));
    let applied = false;
    const apply = () => {
      if (!applied) {
        applied = true;
        if (result.view !== undefined) context.store.accept(sessionId, result.view);
      }
      return context.store.latest(sessionId);
    };
    // If all callers already stopped waiting (e.g. signal aborted), apply background capture to store immediately; otherwise let awaiting caller run apply after Promise.race so onKept doesn't race ahead of answered.
    if (entry.waiters === 0) apply();
    return {
      status: "answered" as const,
      payload: outcome.result.payload,
      view: result.view,
      apply
    };
  });
  const active = Promise.race([executed, abandoned]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
    stopLeft?.();
  });
  entry.promise = active;
  void active.catch(() => undefined);
  void executed.catch(() => undefined).finally(() => {
    if (inFlight.get(sessionId) === entry) inFlight.delete(sessionId);
  });
  void abandoned.then(() => {
    if (inFlight.get(sessionId) === entry) inFlight.delete(sessionId);
  });
  return entry;
}

/**
 * Actively requests a fresh view from the client at most once per call without queuing overlapping probes
 * on the same session, waiting cleanly for the probe answer within the command window or an earlier settled
 * `store.onKept` push.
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
  const inFlight = portProbes(context.port);
  let active = inFlight.get(sessionId);
  if (!active) {
    active = startViewRefreshProbe(context, sessionId, probe, inFlight);
    inFlight.set(sessionId, active);
  }
  active.waiters += 1;
  let stopKept: (() => void) | undefined;
  let stopLeft: (() => void) | undefined;
  let onAbort: (() => void) | undefined;
  const settledOrClosed = new Promise<{ status: "store_settled" } | { status: "probe_aborted" }>((resolve) => {
    stopKept = context.store.onKept((keptSessionId, view) => {
      if (keptSessionId === sessionId && view.settled) resolve({ status: "store_settled" });
    });
    stopLeft = context.store.onLeft((leftSessionId) => {
      if (leftSessionId === sessionId) resolve({ status: "probe_aborted" });
    });
    if (context.store.latest(sessionId)?.settled) resolve({ status: "store_settled" });
    if (signal) {
      if (signal.aborted) {
        resolve({ status: "probe_aborted" });
        return;
      }
      onAbort = () => resolve({ status: "probe_aborted" });
      signal.addEventListener("abort", onAbort, { once: true });
    }
  });
  try {
    const race = await Promise.race([active.promise, settledOrClosed]);
    if (race.status !== "answered") return;
    seen.push(race.apply(), race.payload, race.view);
  } finally {
    active.waiters -= 1;
    if (onAbort !== undefined) signal?.removeEventListener("abort", onAbort);
    stopKept?.();
    stopLeft?.();
  }
}
