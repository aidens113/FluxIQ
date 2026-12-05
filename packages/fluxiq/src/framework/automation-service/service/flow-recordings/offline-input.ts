// The attempt's offline input (t1114 phase B, frozen interface I-9): the two settings as resolved
// for this attempt, the Flow's recordings, this attempt's own recording so far, and the domain's
// half of the state engine. `service.ts` hands it to the answer-first attempt; the offline engine
// (B10b) reads it. Shapes are frozen: a change goes through the phase B sub-supervisor.
//
// A recording's `operations` are the action commands its trace sent, screened as stored. The
// state engine replays the whole trace, not these: `AutomationStudioFlowRecordingTraces.traceOf`
// (`./trace-source.ts`) gives the trace of any recording `list` or `currentRecording` answered.

import type { ClientGatewayTraceJsonValue, ClientGatewayTraceOperation, ClientGatewayTraceStateDomain } from "../../../../client-gateway/index.ts";

export type AutomationStudioOfflineSettingLayer = "default" | "server" | "workspace" | "project" | "client" | "fluxnode" | "run";
export type AutomationStudioOfflineSettingsResolved = {
  recordings: { value: boolean; setBy: AutomationStudioOfflineSettingLayer };
  offlineEngine: { value: boolean; setBy: AutomationStudioOfflineSettingLayer };
};
/**
 * How much of its attempt a recording holds (t1138).
 * - `whole`: the attempt reached its result, and this is its way there, all of it.
 * - `part`: the attempt has not reached its result. It may be carried on, and its recording goes on with it.
 * - `cut`: the attempt went on past what this holds (recordings were off, or Core died with the rest of it), so this is never its whole way.
 */
export type AutomationStudioFlowRecordingWay = "whole" | "part" | "cut";
export type AutomationStudioFlowRecording = {
  recordingId: string; attemptId: string; at: number; route: "explore" | "repair"; place: string;
  way: AutomationStudioFlowRecordingWay;
  operations: readonly ClientGatewayTraceOperation[]; // screened, as stored
  /** Non-secret Flow inputs the recorded attempt ran with, when recorded; absent on older or input-free recordings. */
  inputs?: Readonly<Record<string, ClientGatewayTraceJsonValue>> | undefined;
};
export type AutomationStudioFlowRecordings = {
  list(projectId: string, flowId: string): Promise<readonly AutomationStudioFlowRecording[]>;
  /** The recording one attempt made, where one is kept: an attempt has one, however often it waited. */
  ofAttempt(projectId: string, flowId: string, attemptId: string): Promise<AutomationStudioFlowRecording | undefined>;
  /** Keeps `recording`: the first time as it stands, and after that in place of what was kept of it, until that was whole. */
  save(projectId: string, flowId: string, recording: AutomationStudioFlowRecording): Promise<void>;
  /** Says how much of its attempt a kept recording holds, its trace left as it is. One not kept, or whole, is left as it is. */
  mark(projectId: string, flowId: string, recordingId: string, way: AutomationStudioFlowRecordingWay): Promise<void>;
  replace(projectId: string, flowId: string, oldRecordingId: string, newRecordingId: string, reason: string): Promise<void>; // deletes old, notes reason
  notes(projectId: string, flowId: string): Promise<readonly { recordingId: string; replacedBy: string; reason: string; at: number }[]>;
};
export type AutomationStudioAnswerFirstOfflineInput = {
  settings: AutomationStudioOfflineSettingsResolved;
  recordings: AutomationStudioFlowRecordings;
  currentRecording(): AutomationStudioFlowRecording | undefined; // this attempt's trace so far, screened
  traceStateDomain: ClientGatewayTraceStateDomain | undefined;
};
