// Starting the FluxNode run of a Flow on screen. The run is bound to that Flow itself: the SDK's `startFlowRun(flowId,
// home, ...)` sends the run request's `flow` variant with the person's project as home, and Core resolves the Flow's
// FluxNode from its metadata, or registers one bound to the Flow. So a panel run never guesses a name and is never
// filed under another Flow. `start` is the address to begin on, needed only when the Flow keeps none.

import type { PanelFluxNodeClient } from "./panel-client";

/** What a start is made from. `mode: "explore"` starts fresh; `budgetUsd: 0` runs only what was saved. */
export type FlowRunStartInput = {
  projectId: string;
  flowId: string;
  start?: string | undefined;
  inputs?: Record<string, unknown> | undefined;
  mode?: "auto" | "explore" | undefined;
  budgetUsd?: number | undefined;
  idempotencyKey?: string | undefined;
};

export type FlowRunStarted = { runId: string; name: string };

type FlowRunRequest = NonNullable<Parameters<PanelFluxNodeClient["startFlowRun"]>[2]>;

function optionsOf(input: FlowRunStartInput): FlowRunRequest["options"] {
  const chosen = { ...(input.mode ? { mode: input.mode } : {}), ...(input.budgetUsd === undefined ? {} : { budgetUsd: input.budgetUsd }) };
  return Object.keys(chosen).length ? chosen : undefined;
}

/** The request beside the Flow: the person's start, inputs, options, and the one permission question at the start. */
export function flowRunRequest(input: FlowRunStartInput): FlowRunRequest {
  const options = optionsOf(input);
  const inputs = input.inputs && Object.keys(input.inputs).length ? (input.inputs as NonNullable<FlowRunRequest["inputs"]>) : undefined;
  return {
    ...(input.start?.trim() ? { start: input.start.trim() } : {}),
    ...(inputs ? { inputs } : {}),
    ...(options ? { options } : {}),
    ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}),
    context: { confirmActs: "at_start" }
  };
}

/** Starts the Flow's run and answers at once with its id; follow it with `followFlowRun`. A refusal is `{ ok: false, error }` in the server's words. */
export async function startFlowRun(client: PanelFluxNodeClient, input: FlowRunStartInput): Promise<{ ok: true; run: FlowRunStarted } | { ok: false; error: string }> {
  try {
    const started = await client.startFlowRun(input.flowId, input.projectId, flowRunRequest(input));
    return { ok: true, run: { runId: started.runId, name: started.name } };
  } catch (failure) {
    const message = (failure as { message?: unknown } | null)?.message;
    const refused = typeof (failure as { apiCode?: unknown } | null)?.apiCode === "string";
    if (refused) return { ok: false, error: typeof message === "string" && message ? message : "The run could not be started." };
    throw failure;
  }
}
