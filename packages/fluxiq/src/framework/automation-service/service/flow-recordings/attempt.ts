// One answer-first attempt run with its offline input, recorded for its Flow (t1114 B10a; user,
// 2026-11-30: "ANY further exploration runs/repair runs should be added to the recordings for that
// flow, and used in the offline engine"; recordings and the offline engine are on by default and
// a person may turn either off).
//
// 1. The two settings are resolved for the attempt's project (`../offline-settings/`).
// 2. With recordings on, the attempt runs recorded: the same gateway trace the Lab's exploration
//    arm records, whether or not the Lab's tracing is on
//    (`runtime/recording/gateway-trace/attempt-recording/`). `currentRecording` is that trace as
//    it stands, with its operations so far; it names the build id as its attempt and `explore` as
//    its route, since only the attempt itself knows its own id and route until it ends.
// 3. The attempt runs with its offline input: the settings, the Flow's recordings, the recording
//    so far and the domain's half of the state engine.
// 4. An attempt that explored or repaired (its path says so) then has its recording saved with
//    the Flow under the attempt's id and route. One whose saved Flow held explored nothing and
//    adds none. With recordings off nothing is recorded and nothing is saved.
//
// 5. An attempt that throws keeps its recording too, when it had explored or repaired (t1114 B10c): a
//    run that fails after its work (its offline engine could not run, a provider refused it) still
//    leaves what it explored for the next one. The attempt says who it is as soon as it knows,
//    through `identify` (`AutomationStudioFlowRecordingIdentify`), and what it last said decides:
//    its id, and its route from its path then. One that tried nothing takes that back, so nothing
//    is saved for it. The attempt's own error is what the caller gets either way; a recording that
//    could not be saved then is said in the chat, never in its place.

import { randomUUID } from "node:crypto";
import type { AutomationStudioTaskAttemptPath } from "@fluxiq/contracts/automation";
import type { ClientGatewayTraceStateDomain } from "../../../../client-gateway/index.ts";
import { emitAutomationStudioActivity } from "../../../../runtime/activity/index.ts";
import {
  automationStudioGatewayTraceAttemptRecordings,
  type AutomationStudioGatewayTraceAttemptRecording,
  type AutomationStudioGatewayTraceAttemptRecordings
} from "../../../../runtime/recording/gateway-trace/attempt-recording/index.ts";
import { automationStudioOfflineSettingsFor } from "../offline-settings/index.ts";
import { automationStudioFlowRecordingsOf } from "./of.ts";
import type { AutomationStudioAnswerFirstOfflineInput, AutomationStudioFlowRecording } from "./offline-input.ts";
import { automationStudioFlowRecordingRouteOf } from "./route-of-path.ts";
import { AutomationStudioFlowRecordingTraces } from "./trace-source.ts";

export type AutomationStudioFlowRecordingAttemptTarget = {
  /** The service the attempt runs in: whose settings, recordings and pool these are. */
  owner: object;
  projectId: string;
  flowId: string;
  /** The build's id, which names the attempt's own traced episode. */
  buildId: string;
  /** Where the attempt begins (its start location), kept with the recording. */
  place: string;
  traceStateDomain: ClientGatewayTraceStateDomain | undefined;
  /** The recordings to record through; the process's own unless a test gives its own. */
  recordings?: AutomationStudioGatewayTraceAttemptRecordings;
  now?: () => number;
};

/**
 * How an attempt says who it is while it runs (header, 5): a reader of its id and path as they stand, or
 * `undefined` once it knows it tried nothing. Read only if it throws.
 */
export type AutomationStudioFlowRecordingIdentify = (current: (() => { attemptId: string; path: AutomationStudioTaskAttemptPath }) | undefined) => void;

/** Runs `attempt` with its offline input and keeps its recording with the Flow as described above. */
export async function automationStudioFlowRecordingAttempt<Answer extends { attempt: { attemptId: string; path: AutomationStudioTaskAttemptPath } }>(
  target: AutomationStudioFlowRecordingAttemptTarget,
  attempt: (offline: AutomationStudioAnswerFirstOfflineInput, identify: AutomationStudioFlowRecordingIdentify) => Promise<Answer>
): Promise<Answer> {
  const { owner, projectId, flowId, place, traceStateDomain } = target;
  const settings = await automationStudioOfflineSettingsFor(owner, projectId);
  const recordings = automationStudioFlowRecordingsOf(owner);
  if (!settings.recordings.value) return await attempt({ settings, recordings, currentRecording: () => undefined, traceStateDomain }, () => undefined);
  const recordingId = `recording.${randomUUID()}`;
  const at = (target.now ?? Date.now)();
  let made: AutomationStudioGatewayTraceAttemptRecording | undefined;
  let said: (() => { attemptId: string; path: AutomationStudioTaskAttemptPath }) | undefined;
  const identify: AutomationStudioFlowRecordingIdentify = (current) => { said = current; };
  let ran: { answer: Answer; recording: AutomationStudioGatewayTraceAttemptRecording | undefined };
  try {
    ran = await (target.recordings ?? automationStudioGatewayTraceAttemptRecordings).record(
      { projectId, flowId, episodeId: target.buildId, context: { flowId, place } },
      async (recording) => {
        made = recording;
        const currentRecording = (): AutomationStudioFlowRecording | undefined => recording === undefined
          ? undefined
          : recordingOf(recording, { recordingId, attemptId: target.buildId, at, route: "explore", place });
        return { answer: await attempt({ settings, recordings, currentRecording, traceStateDomain }, identify), recording };
      }
    );
  } catch (error) {
    await keptAfterThrow({ recordings, projectId, flowId, made, said: said?.(), recordingId, at, place });
    throw error;
  }
  const { answer, recording } = ran;
  const route = automationStudioFlowRecordingRouteOf(answer.attempt.path);
  // Read after the attempt's own episode closed, so a recording made here is kept exactly as it closed.
  if (recording !== undefined && route !== undefined) await recordings.save(projectId, flowId, recordingOf(recording, { recordingId, attemptId: answer.attempt.attemptId, at, route, place }));
  return answer;
}

/** A thrown attempt's recording, saved under what it last said of itself where it explored or repaired (header, 5). */
async function keptAfterThrow(input: {
  recordings: AutomationStudioAnswerFirstOfflineInput["recordings"];
  projectId: string;
  flowId: string;
  made: AutomationStudioGatewayTraceAttemptRecording | undefined;
  said: { attemptId: string; path: AutomationStudioTaskAttemptPath } | undefined;
  recordingId: string;
  at: number;
  place: string;
}): Promise<void> {
  const { made, said } = input;
  const route = said === undefined ? undefined : automationStudioFlowRecordingRouteOf(said.path);
  if (made === undefined || said === undefined || route === undefined) return;
  try {
    await input.recordings.save(input.projectId, input.flowId, recordingOf(made, { recordingId: input.recordingId, attemptId: said.attemptId, at: input.at, route, place: input.place }));
  } catch (error) {
    const title = "The recording was not kept";
    emitAutomationStudioActivity({ phase: "failed", label: title, detail: { kind: "note", title, text: `What this attempt explored could not be kept with the Flow for the offline engine (${error instanceof Error ? error.name : "unknown fault"}).` } });
  }
}

/** The recording as it stands, tied to its trace. */
function recordingOf(recording: AutomationStudioGatewayTraceAttemptRecording, fields: Omit<AutomationStudioFlowRecording, "operations">): AutomationStudioFlowRecording {
  return AutomationStudioFlowRecordingTraces.attach({ ...fields, operations: recording.operations() }, (options) => recording.snapshot(options ?? {}));
}
