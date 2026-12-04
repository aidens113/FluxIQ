// Carrying on a run that waits, through the panel's one FluxNode client: a run from its resume handle, with the secret
// inputs the person gave where it needs any. They go into that one request's body and nowhere else: not a store, a URL,
// a message or an error. A refusal is told in Core's words, which name inputs and hold no value.

import { fluxNodeRefusalWords } from "@fluxiq/ui-components";
import { panelFluxNodeClient } from "../panel-client";
import type { PanelRunResult } from "../run-types";

export type RunCarriedOn = { ok: true; runId: string } | { ok: false; sentence: string };

type StartRequest = Parameters<Awaited<ReturnType<typeof panelFluxNodeClient>>["startRun"]>[0];

/** What carrying `result` on adds to its budget: as much again where it ran out, else nothing. */
export function carryOnBudget(result: Pick<PanelRunResult, "status" | "cost">): number {
  return result.status === "budget_out" ? result.cost.usd : 0;
}

/** Carries `result`'s run on and answers the run that does, or why it was refused. */
export async function carryOnRun(result: PanelRunResult, secretInputs?: Record<string, unknown>): Promise<RunCarriedOn> {
  if (result.resumeHandle === undefined) return { ok: false, sentence: "There is nothing to carry on from." };
  const addUsd = carryOnBudget(result);
  try {
    const client = await panelFluxNodeClient();
    const started = await client.startRun({
      resumeHandle: result.resumeHandle,
      ...(addUsd > 0 ? { addBudgetUsd: addUsd } : {}),
      ...(secretInputs === undefined ? {} : { secretInputs: secretInputs as NonNullable<StartRequest["secretInputs"]> })
    });
    return { ok: true, runId: started.runId };
  } catch (failure) {
    const { message, issues } = (failure ?? {}) as { message?: unknown; issues?: unknown };
    return { ok: false, sentence: typeof message === "string" && message !== "" ? fluxNodeRefusalWords(message, issues) : "The run could not be carried on. Try again." };
  }
}
