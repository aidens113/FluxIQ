// The person's runs that wait for their secret inputs, read from Core's run listing. A run carried on keeps its own
// ending, so one a later run of the same FluxNode and attempt carried on is left out.

import type { PanelFluxNodeClient } from "../panel-client";
import type { PanelRunResult } from "../run-types";

export type WaitingRuns = { runs: PanelRunResult[]; nextCursor?: string | undefined };

const PAGE = 50;

/** One page of them, newest first, of `flowId` where given. `nextCursor` is there while earlier runs wait to be looked at. */
export async function loadWaitingRuns(client: PanelFluxNodeClient, query: { flowId?: string | undefined; cursor?: string | undefined } = {}): Promise<WaitingRuns> {
  const page = await client.listRuns({ state: "waiting_for_person", limit: PAGE, ...(query.cursor === undefined ? {} : { cursor: query.cursor }) });
  const read = await Promise.all(page.runs.map(async (run) => (await client.getRun(run.runId)).result));
  const waiting = read.filter((result): result is PanelRunResult => result?.secretInputsNeeded !== undefined && (query.flowId === undefined || result.flowId === query.flowId));
  const carriedOn = await Promise.all(waiting.map((result) => isCarriedOn(client, result)));
  return { runs: waiting.filter((_result, at) => !carriedOn[at]), ...(page.nextCursor === undefined ? {} : { nextCursor: page.nextCursor }) };
}

/**
 * Whether a later run of the same FluxNode ended in the same attempt: it carried this one on. Every page of that FluxNode's
 * runs is read, however many it has run since, so a carry-on is never missed for being past the first page (t1131). A
 * cursor the server already gave is its defect, and is said, never read past.
 */
async function isCarriedOn(client: PanelFluxNodeClient, result: PanelRunResult): Promise<boolean> {
  if (result.attemptId === undefined) return false;
  const followed = new Set<string>();
  let cursor: string | undefined;
  do {
    const named = await client.listRuns({ name: result.name, limit: PAGE, ...(cursor === undefined ? {} : { cursor }) });
    const later = named.runs.filter((run) => run.runId !== result.runId && run.startedAt > result.timings.startedAt && run.endedAt !== undefined);
    for (const run of later) if ((await client.getRun(run.runId)).result?.attemptId === result.attemptId) return true;
    cursor = named.nextCursor;
    if (cursor !== undefined && followed.has(cursor)) throw new Error(`The server gave the runs page cursor ${cursor} twice.`);
    if (cursor !== undefined) followed.add(cursor);
  } while (cursor !== undefined);
  return false;
}
