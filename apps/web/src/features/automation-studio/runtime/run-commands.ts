import type { ProgramCommandTransport } from "../data/program-transport";
import { followFlowRun, panelFluxNodeClient, startFlowRun, type FlowRunStartInput, type FlowRunStarted, type FollowFlowRunOptions, type PanelRunResult, type PanelRunState } from "../fluxnode-runs";
import { commitAutomationStudioMutation } from "../stores/mutation-transaction-store";

// Everything the panel does to a run is a FluxNode run through the SDK client with the panel session
// (`../fluxnode-runs`): running a Flow starts its FluxNode, Stop is the run's stop, and Take control and
// Return control are the run's take-over and hand-back. There is no other door into Core's engine.

/**
 * A refusal or a lost connection, in the words a person reads. `retryable` is set only when the request may not
 * have reached the server (the connection was lost), never for a refusal, which would be refused again.
 */
export type RuntimeRunFailure = { ok: false; error: string; retryable?: true };

function failureWords(failure: unknown, fallback: string, lostByDefault = false): RuntimeRunFailure {
  const error = failure instanceof Error && failure.message ? failure.message : fallback;
  const code = (failure as { code?: unknown; apiCode?: unknown } | null)?.code;
  const refused = typeof (failure as { apiCode?: unknown } | null)?.apiCode === "string";
  const lost = code === "connection" || code === "stream_lost" || (lostByDefault && !refused);
  return lost ? { ok: false, error, retryable: true } : { ok: false, error };
}

/** Starts the Flow's FluxNode and answers at once with the run; `followRuntimeRun` waits for its end. */
export async function startRuntimeRun(input: FlowRunStartInput): Promise<{ ok: true; run: FlowRunStarted } | RuntimeRunFailure> {
  try {
    return await startFlowRun(await panelFluxNodeClient(), input);
  } catch (failure) {
    return failureWords(failure, "The run could not be started.", true);
  }
}

/** Follows a started run to its end. */
export async function followRuntimeRun(runId: string, options: FollowFlowRunOptions = {}): Promise<{ ok: true; result: PanelRunResult } | RuntimeRunFailure> {
  try {
    return { ok: true, result: await followFlowRun(await panelFluxNodeClient(), runId, options) };
  } catch (failure) {
    return failureWords(failure, "The run could not be followed to its end.");
  }
}

/** Stops a run; it ends `stopped` with what it has. */
export async function stopRuntimeRun(runId: string): Promise<{ ok: true } | RuntimeRunFailure> {
  try {
    await (await panelFluxNodeClient()).stop(runId);
    return { ok: true };
  } catch (failure) {
    return failureWords(failure, "The run could not be stopped.");
  }
}

/** The person takes the page; FluxIQ touches nothing until it is handed back. */
export async function takeOverRuntimeRun(runId: string): Promise<{ ok: true } | RuntimeRunFailure> {
  try {
    await (await panelFluxNodeClient()).control(runId, "take_over");
    return { ok: true };
  } catch (failure) {
    return failureWords(failure, "Control could not be handed over.");
  }
}

/** The person hands the page back, and the run goes on. */
export async function handBackRuntimeRun(runId: string): Promise<{ ok: true } | RuntimeRunFailure> {
  try {
    await (await panelFluxNodeClient()).control(runId, "hand_back");
    return { ok: true };
  } catch (failure) {
    return failureWords(failure, "Control could not be handed back.");
  }
}

/** A run's state as the server holds it: still running, or how it ended. */
export async function readRuntimeRun(runId: string): Promise<{ ok: true; state: PanelRunState } | RuntimeRunFailure> {
  try {
    return { ok: true, state: await (await panelFluxNodeClient()).getRun(runId) };
  } catch (failure) {
    return failureWords(failure, "The run could not be read.");
  }
}

/**
 * What the run controls show: whether the run is still going, who has the page, and whether the run is working
 * live or checking itself offline.
 */
export type RuntimeRunControlAnswer = {
  runId: string;
  live: boolean;
  holder: "fluxiq" | "person";
  progress: { label: string; detail?: string } | null;
};

export function commitRuntimeRunChanged(detail: { projectId: string | null; flowId?: string; runId: string }): void {
  commitAutomationStudioMutation({ kind: "runtime-run.changed", ...detail });
}

export function exportRuntimeRunAudit(api: ProgramCommandTransport, payload: { projectId: string; runId: string }) {
  return api.post<{ audit?: any }>("export-flow-run-audit", payload);
}
