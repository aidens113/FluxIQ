// A run as its record keeps it (`./record.ts`): its events and result as told (already withheld), and what it
// carries with every secret value withheld.

import type { FluxNodeRun } from "../fluxnode-run.ts";
import type { FluxNodeRunRecord } from "./record.ts";

export function fluxNodeRunRecordOf(run: FluxNodeRun, kept: { pipeline: boolean; home?: string | undefined; idempotency?: { slot: string; digest: string } | undefined }): FluxNodeRunRecord {
  const { carried, withheld } = run.carriedForRecord();
  const result = run.result;
  return {
    kind: "fluxnode_run", schemaVersion: 1, runId: run.runId, owner: { ...run.owner }, target: { ...run.target }, pipeline: kept.pipeline,
    ...(kept.home === undefined ? {} : { home: kept.home }),
    carried, secretsWithheld: withheld, startedAt: run.startedAt, eventsPath: run.eventsPath,
    ...(run.budgetUsd === undefined ? {} : { budgetUsd: run.budgetUsd }),
    ...(run.settings === undefined ? {} : { settings: structuredClone(run.settings) }),
    ...(kept.idempotency === undefined ? {} : { idempotency: { ...kept.idempotency } }),
    ...(run.segmentRunId === undefined ? {} : { segmentRunId: run.segmentRunId }),
    ...(run.attemptId === undefined ? {} : { attemptId: run.attemptId }),
    events: structuredClone(run.eventsAfter(0)),
    ...(result === undefined ? {} : { result: structuredClone(result) })
  };
}
