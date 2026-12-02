// A stored run read back after Core restarted (`./record.ts`): it tells nothing again, and answers `get`,
// `events` and `list` as it ended.
//
// **A run Core stopped under** (no result in its record) ended with the process. It ends now, waiting for a
// person with a resume handle, as an attempt Core restarted under does (`../result-of.ts`, `interrupted`): the
// person says whether it should go on, and carrying it on continues its act scope and task, so an act that may
// have landed is never pressed again. One whose secret inputs were withheld from its record cannot be continued
// from it, so it ends `stopped`, with no handle.

import type { FluxNodeRunResult } from "@fluxiq/contracts/fluxnode";
import { FluxNodeRun } from "../fluxnode-run.ts";
import type { FluxNodeRunRecord } from "./record.ts";

const INTERRUPTED = "Core restarted while the run was working, and a person needs to say whether it should go on.";

export function fluxNodeRunRestored(record: FluxNodeRunRecord, resumeHandle: string, now: () => number): FluxNodeRun {
  const run = new FluxNodeRun(record.runId, record.target, structuredClone(record.carried), record.eventsPath, now, [], { owner: record.owner, startedAt: record.startedAt });
  run.restore(record.events, record.result, record.budgetUsd);
  run.segmentRunId = typeof record.segmentRunId === "string" ? record.segmentRunId : undefined;
  if (!record.result) run.end(interrupted(record, resumeHandle, now()));
  return run;
}

function interrupted(record: FluxNodeRunRecord, resumeHandle: string, at: number): FluxNodeRunResult {
  const { target } = record;
  const endedAt = Math.max(record.startedAt, at);
  const base = {
    runId: record.runId, name: target.name, specHash: target.specHash, flowId: target.flowId, flowPath: target.flowPath,
    verdict: { label: "unverified" as const }, path: "explored" as const, cost: { calls: 0, tokens: 0, usd: 0 },
    timings: { startedAt: record.startedAt, endedAt, durationMs: endedAt - record.startedAt }, projectId: target.projectId,
    ...(record.carried.correlationId === undefined ? {} : { correlationId: record.carried.correlationId })
  };
  return record.secretsWithheld ? { ...base, status: "stopped" } : { ...base, status: "waiting_for_person", resumeHandle, waitingFor: INTERRUPTED, waitingReason: "person" };
}
