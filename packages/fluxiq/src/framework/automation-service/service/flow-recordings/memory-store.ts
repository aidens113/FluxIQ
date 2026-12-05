// A Flow's recordings for a service with no project storage (in-process hosts and tests), with
// the project store's rules (`./project-store.ts`): each trace copied in closed under the
// recording's id, saving one kept in its place until it was whole, replacing deleting the old one and
// noting why. Held for the life of the process.

import { ClientGatewayTraceMemoryStore } from "../../../../client-gateway/index.ts";
import { automationStudioGatewayTraceClosedCopy, AutomationStudioGatewayTraceRecordingInputs } from "../../../../runtime/recording/gateway-trace/attempt-recording/index.ts";
import type { AutomationStudioFlowRecording, AutomationStudioFlowRecordings, AutomationStudioFlowRecordingWay } from "./offline-input.ts";
import { automationStudioFlowRecordingChecked } from "./recording-check.ts";
import { automationStudioFlowRecordingTraceOperations } from "./trace-operations.ts";
import { AutomationStudioFlowRecordingTraces } from "./trace-source.ts";

type Kept = { readonly row: Pick<AutomationStudioFlowRecording, "recordingId" | "attemptId" | "at" | "route" | "place" | "way">; readonly store: ClientGatewayTraceMemoryStore };
type Note = { readonly recordingId: string; readonly replacedBy: string; readonly reason: string; readonly at: number };

export class AutomationStudioMemoryFlowRecordings implements AutomationStudioFlowRecordings {
  private readonly kept = new Map<string, Map<string, Kept>>();
  private readonly noted = new Map<string, Map<string, Note>>();
  private readonly now: () => number;

  constructor(options: { now?: () => number } = {}) {
    this.now = options.now ?? Date.now;
  }

  async list(projectId: string, flowId: string): Promise<readonly AutomationStudioFlowRecording[]> {
    const kept = [...(this.kept.get(flowKey(projectId, flowId))?.values() ?? [])].sort((left, right) => left.row.at - right.row.at || left.row.recordingId.localeCompare(right.row.recordingId));
    const recordings: AutomationStudioFlowRecording[] = [];
    for (const { row, store } of kept) {
      const operations = automationStudioFlowRecordingTraceOperations(await store.readEventRange(row.recordingId, 1, Number.MAX_SAFE_INTEGER));
      const inputs = AutomationStudioGatewayTraceRecordingInputs.fromManifest(await store.readManifest(row.recordingId));
      recordings.push(AutomationStudioFlowRecordingTraces.attach({ ...row, operations, ...(inputs === undefined ? {} : { inputs }) }, async (options) => {
        if (options?.into === undefined && options?.asTraceId === undefined) return { store, traceId: row.recordingId };
        const asTraceId = options.asTraceId ?? row.recordingId;
        return { store: await automationStudioGatewayTraceClosedCopy({ store, traceId: row.recordingId, asTraceId, now: this.now, ...(options.into === undefined ? {} : { into: options.into }) }), traceId: asTraceId };
      }));
    }
    return Object.freeze(recordings);
  }

  async save(projectId: string, flowId: string, recording: AutomationStudioFlowRecording): Promise<void> {
    const row = automationStudioFlowRecordingChecked(recording);
    const flow = this.kept.get(flowKey(projectId, flowId)) ?? new Map<string, Kept>();
    if (flow.get(row.recordingId)?.row.way === "whole") return;
    const store = new ClientGatewayTraceMemoryStore();
    const copied = await AutomationStudioFlowRecordingTraces.traceOf(recording, { asTraceId: row.recordingId, into: store });
    if (copied === undefined) throw new Error(`Recording ${row.recordingId} carries no trace, so there is nothing to keep (only a recording an attempt made, or one listed, can be saved).`);
    flow.set(row.recordingId, { row, store });
    this.kept.set(flowKey(projectId, flowId), flow);
  }

  async ofAttempt(projectId: string, flowId: string, attemptId: string): Promise<AutomationStudioFlowRecording | undefined> {
    return (await this.list(projectId, flowId)).find((recording) => recording.attemptId === attemptId);
  }

  async mark(projectId: string, flowId: string, recordingId: string, way: AutomationStudioFlowRecordingWay): Promise<void> {
    const flow = this.kept.get(flowKey(projectId, flowId));
    const kept = flow?.get(recordingId);
    if (flow === undefined || kept === undefined || kept.row.way === "whole") return;
    flow.set(recordingId, { ...kept, row: { ...kept.row, way } });
  }

  async replace(projectId: string, flowId: string, oldRecordingId: string, newRecordingId: string, reason: string): Promise<void> {
    const why = typeof reason === "string" ? reason.trim() : "";
    if (!why) throw new Error("A replaced recording needs the reason it was replaced.");
    if (typeof newRecordingId !== "string" || !newRecordingId.trim()) throw new Error("A replaced recording needs the recording that replaces it.");
    if (oldRecordingId === newRecordingId) throw new Error("A recording cannot replace itself.");
    const key = flowKey(projectId, flowId);
    const notes = this.noted.get(key) ?? new Map<string, Note>();
    const earlier = notes.get(oldRecordingId);
    if (earlier !== undefined) {
      if (earlier.replacedBy !== newRecordingId) throw new Error(`Recording ${oldRecordingId} of this Flow was already replaced by ${earlier.replacedBy}.`);
      return;
    }
    if (this.kept.get(key)?.delete(oldRecordingId) !== true) throw new Error(`Recording ${oldRecordingId} is not one of this Flow's recordings.`);
    notes.set(oldRecordingId, Object.freeze({ recordingId: oldRecordingId, replacedBy: newRecordingId, reason: why, at: this.now() }));
    this.noted.set(key, notes);
  }

  async notes(projectId: string, flowId: string): Promise<readonly { recordingId: string; replacedBy: string; reason: string; at: number }[]> {
    return Object.freeze([...(this.noted.get(flowKey(projectId, flowId))?.values() ?? [])].sort((left, right) => left.at - right.at || left.recordingId.localeCompare(right.recordingId)));
  }
}

function flowKey(projectId: string, flowId: string): string {
  return `${projectId}\u0000${flowId}`;
}
