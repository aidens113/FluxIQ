// One attempt a FluxNode run made, from what Core already keeps (t1114 B13): the attempt's own record beside its Flow
// (`../../answer-first/attempt-store/`: its row, its trail as its judge reads it, the steps it wrote, what it tried, its
// result, how a replay was checked), found by its id wherever it worked (a pinned run's attempt works in a Flow beside the pinned one), then the
// runtime session it ran under (`./session-evidence.ts`), the datasets its runs stored (`./dataset-evidence.ts`), and its
// saved Flow's recorded runs, whichever segment it is on (`./flow-runs.ts`).
//
// The attempt store is reached by a dynamic import, as the run's context reaches it (`../run-context/`): a static one
// would close a module cycle through the attempt, which the service's barrel already reaches.

import type { FluxNodeAttemptEvidence, FluxNodeEvidenceGap } from "@fluxiq/contracts/fluxnode";
import type { AutomationStudioService } from "../../../service.ts";
import type { AutomationStudioAnswerFirstAttemptRecord } from "../../answer-first/attempt-store/index.ts";
import { fluxNodePathOfAttempt } from "../attempt-path.ts";
import { fluxNodeDatasetEvidence } from "./dataset-evidence.ts";
import { fluxNodeEvidenceJson } from "./evidence-json.ts";
import { fluxNodeFlowRunsOf } from "./flow-runs.ts";
import { fluxNodeSessionEvidence } from "./session-evidence.ts";

const ID = /^[A-Za-z0-9._:-]{1,128}$/u;

export type FluxNodeAttemptAt = {
  projectId: string;
  attemptId: string;
  /** The run's own Flow: where the attempt is looked for when nothing noted where it worked. */
  flowId: string;
  /** The attempt segments this Core's FluxNode runs of it ran (`../run-registry.ts`, `segmentsOf`): where a carried-on attempt's earlier Flow run is found. */
  segmentRunIds?: readonly string[] | undefined;
};

export async function fluxNodeAttemptEvidence(service: AutomationStudioService, at: FluxNodeAttemptAt, gaps: FluxNodeEvidenceGap[]): Promise<FluxNodeAttemptEvidence | undefined> {
  const { projectId, attemptId } = at;
  // A record that cannot be read is said so, as a gap; it is never read as no attempt.
  const read = await recordOf(service, at).then((record) => ({ record }), () => ({ unreadable: true as const }));
  if ("unreadable" in read) {
    gaps.push({ part: "attempt", attemptId, reason: "Core could not read the record this run's attempt left." });
    return undefined;
  }
  const { record } = read;
  if (!record) {
    gaps.push({ part: "attempt", attemptId, reason: "Core keeps no record of this run's attempt." });
    return undefined;
  }
  const { attempt } = record;
  const sessionRunId = attempt.runId !== undefined && ID.test(attempt.runId) ? attempt.runId : undefined;
  const session = sessionRunId === undefined ? { actions: [], runtimeEvents: [] } : await fluxNodeSessionEvidence(service, { projectId, runId: sessionRunId, attemptId }, gaps);
  const rowsRunId = record.result?.rows?.runId;
  const runIds = [...new Set([sessionRunId, rowsRunId].filter((runId): runId is string => runId !== undefined))];
  const datasets = await fluxNodeDatasetEvidence(service, { projectId, runIds, attemptId }, gaps);
  const segmentRunIds = [...(at.segmentRunIds ?? []), ...(sessionRunId === undefined ? [] : [sessionRunId])];
  const flowRuns = await fluxNodeFlowRunsOf(service, { projectId, attemptId, startedAt: attempt.startedAtMs, segmentRunIds }, gaps);
  return {
    attemptId, flowId: attempt.flowId ?? at.flowId, ordinal: attempt.ordinal, route: attempt.path, path: fluxNodePathOfAttempt(attempt.path), status: attempt.status,
    ...(attempt.status === "waiting_for_person" ? { waitingFor: attempt.waitingFor } : {}),
    ...(attempt.startedFrom ? { startedFrom: { ...attempt.startedFrom } } : {}),
    spend: { ...attempt.spend }, budgetUsd: attempt.budget.usd, liveSteps: attempt.liveSteps,
    ...(attempt.simulation ? { simulation: { ...attempt.simulation } } : {}),
    loopsCaught: fluxNodeEvidenceJson(attempt.loopsCaught), startedAt: attempt.startedAtMs,
    ...(attempt.endedAtMs === undefined ? {} : { endedAt: attempt.endedAtMs }),
    ...(sessionRunId === undefined ? {} : { sessionRunId }),
    ...(record.candidateId !== undefined && ID.test(record.candidateId) ? { candidateId: record.candidateId } : {}),
    ...(record.draftKept === undefined ? {} : { draftKept: record.draftKept }),
    ...(record.replay === undefined ? {} : { replay: fluxNodeEvidenceJson(record.replay) }),
    trail: (record.judgeEvidence?.trail ?? []).map((step) => fluxNodeEvidenceJson(step)),
    steps: (record.steps ?? []).map((step) => fluxNodeEvidenceJson(step)),
    tried: fluxNodeEvidenceJson(record.tried),
    ...(record.result === undefined ? {} : { taskResult: fluxNodeEvidenceJson(record.result) }),
    ...(session.runDetail === undefined ? {} : { runDetail: session.runDetail }),
    actions: session.actions, runtimeEvents: session.runtimeEvents, flowRuns, datasets
  };
}

/**
 * The attempt's record, wherever it worked, as every reader sees it: one left unended that nobody is working on any more
 * (parked, or stopped with its Core) waits for a person (`../../answer-first/interrupted/`). Nothing where none is kept.
 * Throws where one cannot be read.
 */
async function recordOf(service: AutomationStudioService, at: FluxNodeAttemptAt): Promise<AutomationStudioAnswerFirstAttemptRecord | undefined> {
  const { automationStudioAnswerFirstAttemptStoreOf } = await import("../../answer-first/attempt-store/index.ts");
  const store = automationStudioAnswerFirstAttemptStoreOf(service, { paths: service.projectPaths, flows: service.flowPaths, projects: service.projects });
  const flowId = (await store.locator.flowOfAttempt(at.projectId, at.attemptId)) ?? at.flowId;
  const record = await store.get(at.projectId, flowId, at.attemptId);
  if (!record) return undefined;
  const { automationStudioAnswerFirstInterruptedView, automationStudioAnswerFirstLiveAttemptsOf } = await import("../../answer-first/interrupted/index.ts");
  return automationStudioAnswerFirstLiveAttemptsOf(service).has(at.attemptId) ? record : automationStudioAnswerFirstInterruptedView(record) ?? record;
}
