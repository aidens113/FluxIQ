// The saved Flow's runs inside one attempt, oldest first (t1114 B13): each recorded as a run of the Flow under its own
// session, `<segment run id>.flow-run` (`../../answer-first/flow-run/flow-run.ts`, `automationStudioAnswerFirstFlowRunSession`).
//
// **Read by id, from the segments Core knows** (t1114 B14). An attempt's record names only its latest segment's run (a
// carry-on opens a new one), and the saved Flow runs in the segment that opened the attempt
// (`../../answer-first/attempt/flow-stage.ts`: never on a carry-on). So the segments are the attempt's latest and every
// one this Core's FluxNode runs of the attempt ran (`../run-registry.ts`, `segmentsOf`). Each is the attempt's when its
// own session says so (`metadata.explorationAttempt.attemptId`, written as every segment opens,
// `../../answer-first/rows/exploration-session.ts`), and its Flow run is the session `<segment>.flow-run` whose marker
// names that segment. Every read is a strict read of one session by its id: one that fails is a gap.
//
// This replaced reading the Flow's run listing since the attempt began. That listing answers "no runs" whenever the
// typed run store cannot be opened (`../../summaries/store.ts`, `listFlowRunSummaries`, which then falls back to an
// index that is empty once the typed store is in use), so evidence could say "no Flow run" with no gap.
//
// **The opening segment.** Its session started when the attempt did (`../../answer-first/attempt/run-attempt.ts`:
// `startedAtMs` is the opening segment's session start). Where a later segment is read and no known segment is the
// opening one, a saved Flow's run there cannot be read, and the evidence says so as a gap rather than reading it as none.

import type { FluxNodeEvidenceFlowRun, FluxNodeEvidenceGap } from "@fluxiq/contracts/fluxnode";
import type { AutomationStudioService } from "../../../service.ts";
import { fluxNodeSessionEvidence } from "./session-evidence.ts";

const ID = /^[A-Za-z0-9._:-]{1,128}$/u;

export type FluxNodeFlowRunsAt = {
  projectId: string;
  attemptId: string;
  /** When the attempt began: its opening segment's session start. */
  startedAt: number;
  /** The attempt's segments Core knows: its latest, and every one its FluxNode runs ran. */
  segmentRunIds: readonly string[];
};

type Service = Pick<AutomationStudioService, "getRuntimeSession" | "getFlowRunDetail" | "listFlowRunActions" | "listFlowRunEvents">;
type Recorded = { sessionRunId: string; segmentRunId: string; startedAt: number };

export async function fluxNodeFlowRunsOf(service: Service, at: FluxNodeFlowRunsAt, gaps: FluxNodeEvidenceGap[]): Promise<FluxNodeEvidenceFlowRun[]> {
  const { automationStudioAnswerFirstFlowRunSessionId } = await import("../../answer-first/flow-run/index.ts");
  const found = await recordedRuns(service, at, automationStudioAnswerFirstFlowRunSessionId).then((read) => read, () => ({ unreadable: true as const }));
  if ("unreadable" in found) {
    gaps.push({ part: "session", attemptId: at.attemptId, reason: "Core could not read the runs of this attempt's Flow, so the saved Flow's runs inside it are not given here." });
    return [];
  }
  if (found.openingUnknown) gaps.push({ part: "session", attemptId: at.attemptId, reason: "Core does not know the run that opened this attempt, so a saved Flow's run in it is not given here." });
  const read: FluxNodeEvidenceFlowRun[] = [];
  for (const run of found.runs) {
    const session = await fluxNodeSessionEvidence(service, { projectId: at.projectId, runId: run.sessionRunId, attemptId: at.attemptId }, gaps);
    if (session.runDetail !== undefined) read.push({ sessionRunId: run.sessionRunId, segmentRunId: run.segmentRunId, runDetail: session.runDetail, actions: session.actions, runtimeEvents: session.runtimeEvents });
  }
  return read;
}

/**
 * The attempt's recorded runs of its saved Flow, oldest first, and whether a later segment was read while the opening
 * one was not (so one is known to exist and is not known). Throws where a session cannot be read.
 */
async function recordedRuns(service: Pick<AutomationStudioService, "getRuntimeSession">, at: FluxNodeFlowRunsAt, flowRunOf: (segmentRunId: string) => string): Promise<{ runs: Recorded[]; openingUnknown: boolean }> {
  const runs: Recorded[] = [];
  let opening = false;
  let later = false;
  for (const segmentRunId of new Set(at.segmentRunIds)) {
    const sessionRunId = flowRunOf(segmentRunId);
    if (!ID.test(segmentRunId) || !ID.test(sessionRunId)) continue;
    const segment = await service.getRuntimeSession(at.projectId, segmentRunId);
    if (!segment || markerOf(segment.metadata, "explorationAttempt")?.attemptId !== at.attemptId) continue;
    if (segment.startedAt === at.startedAt) opening = true;
    else later = true;
    const recorded = await service.getRuntimeSession(at.projectId, sessionRunId);
    if (!recorded || markerOf(recorded.metadata, "attemptFlowRun")?.attemptRunId !== segmentRunId) continue;
    runs.push({ sessionRunId, segmentRunId, startedAt: recorded.startedAt ?? recorded.queuedAt });
  }
  return { runs: runs.sort((one, other) => one.startedAt - other.startedAt), openingUnknown: later && !opening };
}

function markerOf(metadata: Readonly<Record<string, unknown>> | undefined, key: string): Readonly<Record<string, unknown>> | undefined {
  const marker = metadata?.[key];
  return typeof marker === "object" && marker !== null && !Array.isArray(marker) ? marker as Readonly<Record<string, unknown>> : undefined;
}
