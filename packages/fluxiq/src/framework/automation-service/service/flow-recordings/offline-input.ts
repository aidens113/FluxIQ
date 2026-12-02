// The attempt's offline input (t1114 phase B, frozen interface I-9): the two settings as resolved
// for this attempt, the Flow's recordings, this attempt's own recording so far, and the domain's
// half of the state engine. `service.ts` hands it to the answer-first attempt; the offline engine
// (B10b) reads it. Shapes are frozen: a change goes through the phase B sub-supervisor.
//
// A recording's `operations` are the action commands its trace sent, screened as stored. The
// state engine replays the whole trace, not these: `AutomationStudioFlowRecordingTraces.traceOf`
// (`./trace-source.ts`) gives the trace of any recording `list` or `currentRecording` answered.

import type { ClientGatewayTraceOperation, ClientGatewayTraceStateDomain } from "../../../../client-gateway/index.ts";

export type AutomationStudioOfflineSettingLayer = "default" | "server" | "workspace" | "project" | "client" | "fluxnode" | "run";
export type AutomationStudioOfflineSettingsResolved = {
  recordings: { value: boolean; setBy: AutomationStudioOfflineSettingLayer };
  offlineEngine: { value: boolean; setBy: AutomationStudioOfflineSettingLayer };
};
export type AutomationStudioFlowRecording = {
  recordingId: string; attemptId: string; at: number; route: "explore" | "repair"; place: string;
  operations: readonly ClientGatewayTraceOperation[]; // screened, as stored
};
export type AutomationStudioFlowRecordings = {
  list(projectId: string, flowId: string): Promise<readonly AutomationStudioFlowRecording[]>;
  save(projectId: string, flowId: string, recording: AutomationStudioFlowRecording): Promise<void>;
  replace(projectId: string, flowId: string, oldRecordingId: string, newRecordingId: string, reason: string): Promise<void>; // deletes old, notes reason
  notes(projectId: string, flowId: string): Promise<readonly { recordingId: string; replacedBy: string; reason: string; at: number }[]>;
};
export type AutomationStudioAnswerFirstOfflineInput = {
  settings: AutomationStudioOfflineSettingsResolved;
  recordings: AutomationStudioFlowRecordings;
  currentRecording(): AutomationStudioFlowRecording | undefined; // this attempt's trace so far, screened
  traceStateDomain: ClientGatewayTraceStateDomain | undefined;
};
