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
// 4. **An attempt has one recording** (t1138). One that waits (for a client, a person or money) and is
//    carried on goes on with the recording it began, its segments joined in order, read from what is
//    stored, so a Core that restarted between goes on with it too (`./carried-on.ts`).
// 5. What it made is saved with the Flow under the attempt's id and route: `whole` once the attempt
//    reached its result, and until then as the `part` it is, which nothing counts as a way to a result.
//    An attempt that ran its saved Flow to its result explored nothing and adds none, unless it had
//    waited part way and so had begun one. A segment that sent nothing adds nothing. With
//    recordings off nothing is recorded and nothing is saved.
// 6. An attempt that throws keeps its recording too (t1114 B10c): a run that fails after its work (its
//    offline engine could not run, a provider refused it) still leaves what it explored for the
//    next one. The attempt says who it is as soon as it knows, and how it ended once that is stored,
//    through `identify` (`AutomationStudioFlowRecordingIdentify`), and what it last said decides.
//    One that tried nothing takes that back, so nothing is saved for it. The attempt's own error is
//    what the caller gets either way; a recording that could not be saved then is said in the chat,
//    never in its place.

import { randomUUID } from "node:crypto";
import type { AutomationStudioTaskAttempt } from "@fluxiq/contracts/automation";
import type { ClientGatewayTraceStateDomain } from "../../../../client-gateway/index.ts";
import { emitAutomationStudioActivity } from "../../../../runtime/activity/index.ts";
import {
  automationStudioGatewayTraceAttemptRecordings,
  automationStudioGatewayTraceJoinedCopy,
  AutomationStudioGatewayTraceRecordingInputs,
  type AutomationStudioGatewayTraceAttemptRecording,
  type AutomationStudioGatewayTraceAttemptRecordings
} from "../../../../runtime/recording/gateway-trace/attempt-recording/index.ts";
import { automationStudioOfflineSettingsFor } from "../offline-settings/index.ts";
import { automationStudioFlowRecordingInputsOf } from "./attempt-inputs.ts";
import { automationStudioFlowRecordingGoingOn, type AutomationStudioFlowRecordingCarriedOn } from "./carried-on.ts";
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
  /** The attempt this run carries on, where it does: it goes on with the recording that one began. */
  carriedOn?: AutomationStudioFlowRecordingCarriedOn | undefined;
  /** Optional non-secret Flow inputs the attempt runs with, when passed directly by the caller. */
  inputs?: Readonly<Record<string, unknown>> | undefined;
  /** The recordings to record through; the process's own unless a test gives its own. */
  recordings?: AutomationStudioGatewayTraceAttemptRecordings;
  now?: () => number;
};

/** What an attempt says of itself: who it is, how it has gone at its task, and where it stands. */
type Said = Pick<AutomationStudioTaskAttempt, "attemptId" | "path" | "status">;

/**
 * How an attempt says who it is while it runs (header, 6): a reader of its id, path and status as they stand, or
 * `undefined` once it knows it tried nothing. Read only if it throws.
 */
export type AutomationStudioFlowRecordingIdentify = (current: (() => Said) | undefined) => void;

/** Runs `attempt` with its offline input and keeps its recording with the Flow as described above. */
export async function automationStudioFlowRecordingAttempt<Answer extends { attempt: Said }>(
  target: AutomationStudioFlowRecordingAttemptTarget,
  attempt: (offline: AutomationStudioAnswerFirstOfflineInput, identify: AutomationStudioFlowRecordingIdentify) => Promise<Answer>
): Promise<Answer> {
  const { owner, projectId, flowId, place, traceStateDomain } = target;
  const settings = await automationStudioOfflineSettingsFor(owner, projectId);
  const recordings = automationStudioFlowRecordingsOf(owner);
  // Read before the attempt runs, and with recordings off too: what it began is then gone on past, and says so.
  const goingOn = await automationStudioFlowRecordingGoingOn({ recordings, projectId, flowId, carriedOn: target.carriedOn, domain: traceStateDomain });
  if (!settings.recordings.value) return await attempt({ settings, recordings, currentRecording: () => undefined, traceStateDomain }, () => undefined);
  const { kept } = goingOn;
  const begun = { recordingId: kept?.recordingId ?? `recording.${randomUUID()}`, at: kept?.at ?? (target.now ?? Date.now)(), place: kept?.place ?? place };
  let activeOffline: AutomationStudioAnswerFirstOfflineInput | undefined;
  const currentInputs = () =>
    AutomationStudioGatewayTraceRecordingInputs.nonSecret(target.inputs)
    ?? (activeOffline === undefined ? undefined : automationStudioFlowRecordingInputsOf(activeOffline))
    ?? kept?.inputs;
  /** The attempt's recording as it stands: what it began, and what this segment sent. */
  const asItStands = (made: AutomationStudioGatewayTraceAttemptRecording, said: Pick<AutomationStudioFlowRecording, "attemptId" | "route"> & { achieved: boolean }): AutomationStudioFlowRecording => {
    const way = goingOn.lacks(made.operations()) ? "cut" : said.achieved ? "whole" : "part";
    const inputs = currentInputs();
    const fields = {
      ...begun,
      attemptId: said.attemptId,
      route: said.route,
      way,
      operations: [...(kept?.operations ?? []), ...made.operations()],
      ...(inputs === undefined ? {} : { inputs })
    } as const;
    return AutomationStudioFlowRecordingTraces.attach(fields, async (options) => {
      const recordingInputs = currentInputs() ?? inputs;
      if (kept === undefined) return await made.snapshot({ ...options, ...(recordingInputs === undefined ? {} : { recordingInputs }) });
      const earlier = await AutomationStudioFlowRecordingTraces.traceOf(kept);
      if (earlier === undefined) throw new Error(`Recording ${kept.recordingId} carries no trace to go on from.`);
      return await automationStudioGatewayTraceJoinedCopy({
        earlier,
        later: await made.snapshot(),
        asTraceId: options?.asTraceId ?? earlier.traceId,
        into: options?.into,
        ...(recordingInputs === undefined ? {} : { recordingInputs })
      });
    });
  };
  /** Keeps what was made, as `said` decides (header, 5). */
  const keep = async (made: AutomationStudioGatewayTraceAttemptRecording | undefined, said: Said | undefined): Promise<void> => {
    if (made === undefined) return;
    const achieved = said?.status === "achieved";
    if (made.operations().length === 0 || said === undefined) {
      // It sent nothing more: what is kept of it is what it was, and whole where that was all there was to do.
      if (kept !== undefined) await recordings.mark(projectId, flowId, kept.recordingId, goingOn.lacks([]) ? "cut" : achieved ? "whole" : "part");
      return;
    }
    const route = automationStudioFlowRecordingRouteOf(said.path) ?? kept?.route ?? (achieved ? undefined : "explore");
    if (route !== undefined) await recordings.save(projectId, flowId, asItStands(made, { attemptId: said.attemptId, route, achieved }));
  };
  let made: AutomationStudioGatewayTraceAttemptRecording | undefined;
  let said: (() => Said) | undefined;
  let answer: Answer;
  try {
    answer = await (target.recordings ?? automationStudioGatewayTraceAttemptRecordings).record(
      { projectId, flowId, episodeId: target.buildId, context: { flowId, place } },
      async (recording) => {
        made = recording;
        const offline: AutomationStudioAnswerFirstOfflineInput = {
          settings,
          recordings,
          currentRecording: () => recording === undefined ? undefined : asItStands(recording, { attemptId: target.buildId, route: kept?.route ?? "explore", achieved: false }),
          traceStateDomain
        };
        activeOffline = offline;
        return await attempt(offline, (current) => { said = current; });
      }
    );
  } catch (error) {
    await keptAfterThrow(() => keep(made, said?.()));
    throw error;
  }
  // Read after the attempt's own episode closed, so a recording made here is kept exactly as it closed.
  await keep(made, answer.attempt);
  return answer;
}

/** A thrown attempt's recording, kept under what it last said of itself (header, 6). */
async function keptAfterThrow(keep: () => Promise<void>): Promise<void> {
  try {
    await keep();
  } catch (error) {
    const title = "The recording was not kept";
    emitAutomationStudioActivity({ phase: "failed", label: title, detail: { kind: "note", title, text: `What this attempt explored could not be kept with the Flow for the offline engine (${error instanceof Error ? error.name : "unknown fault"}).` } });
  }
}
