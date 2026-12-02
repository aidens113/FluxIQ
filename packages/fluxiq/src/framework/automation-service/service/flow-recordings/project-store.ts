// A Flow's recordings kept in its project's database (t1114 B10a; user, 2026-11-30: every
// exploration and repair run is added to its Flow's recordings; a replaced one is deleted with
// the reason noted on the Flow).
//
// - **The trace is the record.** Saving copies the recording's gateway trace, closed, into the
//   project's persisted trace store under the recording's id, sealed with the project's content
//   protection as every trace there is. That store keeps event bodies as content-defined chunks
//   stored once per project, so a page state two recordings share is stored once. A row then
//   names the recording: its Flow, attempt, when, how it was made and where it began.
// - **Operations are read from the trace**, never stored beside it, so they stay as sealed as it.
// - **Saving is idempotent** by recording id, and a copy that fails part way is removed, so a
//   retry starts clean.
// - **Replacing** deletes the old recording's row and trace and writes the note in its place: why,
//   and which recording replaced it. Replacing again by the same recording is a no-op that still
//   finishes removing a trace an earlier attempt left.
//
// Every operation leases the project's database for itself only, as the trace store does.

import {
  AUTOMATION_STUDIO_PROJECT_ADMINISTRATION_MIGRATIONS,
  AutomationStudioProjectGatewayTraceStore,
  AutomationStudioSchemaMigrationRunner,
  automationStudioSchemaMigrationOrder,
  type AutomationStudioProjectContentProtection,
  type AutomationStudioProjectDatabase,
  type AutomationStudioProjectDatabasePool
} from "../../../persistence/automation/index.ts";
import { AutomationStudioGatewayTraceProjectStore } from "../../../../runtime/recording/gateway-trace/wiring/index.ts";
import { automationStudioGatewayTraceClosedCopy } from "../../../../runtime/recording/gateway-trace/attempt-recording/index.ts";
import type { AutomationStudioFlowRecording, AutomationStudioFlowRecordings } from "./offline-input.ts";
import { automationStudioFlowRecordingChecked } from "./recording-check.ts";
import { AUTOMATION_STUDIO_FLOW_RECORDINGS_MIGRATION } from "./schema.ts";
import { automationStudioFlowRecordingTraceOperations } from "./trace-operations.ts";
import { AutomationStudioFlowRecordingTraces } from "./trace-source.ts";

type RecordingRow = { recording_id: string; attempt_id: string; at_ms: number; route: "explore" | "repair"; place: string };
type NoteRow = { recording_id: string; replaced_by: string; reason: string; at_ms: number };

/** Whether anything of a trace is held: its manifest, an event or an artifact (the trace store's own test of a trace). */
const TRACE_PRESENT = `select (exists (select 1 from client_gateway_traces where trace_id = ?)
  or exists (select 1 from client_gateway_trace_events where trace_id = ?)
  or exists (select 1 from client_gateway_trace_artifacts where trace_id = ?)) as present`;

const MIGRATIONS = automationStudioSchemaMigrationOrder(AUTOMATION_STUDIO_PROJECT_ADMINISTRATION_MIGRATIONS, [AUTOMATION_STUDIO_FLOW_RECORDINGS_MIGRATION]);

export class AutomationStudioProjectFlowRecordings implements AutomationStudioFlowRecordings {
  private readonly pool: AutomationStudioProjectDatabasePool;
  private readonly protection: () => AutomationStudioProjectContentProtection | undefined;
  private readonly now: () => number;

  constructor(input: { pool: AutomationStudioProjectDatabasePool; protection: () => AutomationStudioProjectContentProtection | undefined; now?: () => number }) {
    this.pool = input.pool;
    this.protection = input.protection;
    this.now = input.now ?? Date.now;
  }

  async list(projectId: string, flowId: string): Promise<readonly AutomationStudioFlowRecording[]> {
    const rows = await this.withDatabase(projectId, (sql) => sql.all<RecordingRow>(
      "select recording_id, attempt_id, at_ms, route, place from automation_flow_recordings where flow_id = ? order by at_ms, recording_id",
      [flowId]
    ));
    const traces = this.traceStore(projectId);
    const recordings: AutomationStudioFlowRecording[] = [];
    for (const row of rows) {
      const operations = automationStudioFlowRecordingTraceOperations(await traces.readEventRange(row.recording_id, 1, Number.MAX_SAFE_INTEGER));
      const recording = { recordingId: row.recording_id, attemptId: row.attempt_id, at: row.at_ms, route: row.route, place: row.place, operations };
      recordings.push(AutomationStudioFlowRecordingTraces.attach(recording, async (options) => {
        if (options?.into === undefined && options?.asTraceId === undefined) return { store: traces, traceId: row.recording_id };
        const asTraceId = options.asTraceId ?? row.recording_id;
        return { store: await automationStudioGatewayTraceClosedCopy({ store: traces, traceId: row.recording_id, asTraceId, now: this.now, ...(options.into === undefined ? {} : { into: options.into }) }), traceId: asTraceId };
      }));
    }
    return Object.freeze(recordings);
  }

  async save(projectId: string, flowId: string, recording: AutomationStudioFlowRecording): Promise<void> {
    const checked = automationStudioFlowRecordingChecked(recording);
    const kept = await this.withDatabase(projectId, (sql) => sql.get<{ recording_id: string }>("select recording_id from automation_flow_recordings where flow_id = ? and recording_id = ?", [flowId, checked.recordingId]));
    if (kept !== undefined) return;
    const traces = this.traceStore(projectId);
    if (await traces.readManifest(checked.recordingId) === undefined) await this.copyTrace(projectId, recording, checked.recordingId);
    await this.withDatabase(projectId, (sql) => sql.run(
      "insert into automation_flow_recordings (flow_id, recording_id, attempt_id, at_ms, route, place) values (?, ?, ?, ?, ?, ?) on conflict (flow_id, recording_id) do nothing",
      [flowId, checked.recordingId, checked.attemptId, checked.at, checked.route, checked.place]
    ));
  }

  async replace(projectId: string, flowId: string, oldRecordingId: string, newRecordingId: string, reason: string): Promise<void> {
    const why = typeof reason === "string" ? reason.trim() : "";
    if (!why) throw new Error("A replaced recording needs the reason it was replaced.");
    if (typeof newRecordingId !== "string" || !newRecordingId.trim()) throw new Error("A replaced recording needs the recording that replaces it.");
    if (oldRecordingId === newRecordingId) throw new Error("A recording cannot replace itself.");
    await this.withDatabase(projectId, (sql) => sql.transaction(async (unit) => {
      const noted = await unit.get<NoteRow>("select recording_id, replaced_by, reason, at_ms from automation_flow_recording_notes where flow_id = ? and recording_id = ?", [flowId, oldRecordingId]);
      if (noted !== undefined) {
        if (noted.replaced_by !== newRecordingId) throw new Error(`Recording ${oldRecordingId} of this Flow was already replaced by ${noted.replaced_by}.`);
        return;
      }
      const deleted = await unit.run("delete from automation_flow_recordings where flow_id = ? and recording_id = ?", [flowId, oldRecordingId]);
      if (deleted.changes === 0) throw new Error(`Recording ${oldRecordingId} is not one of this Flow's recordings.`);
      await unit.run("insert into automation_flow_recording_notes (flow_id, recording_id, replaced_by, reason, at_ms) values (?, ?, ?, ?, ?)", [flowId, oldRecordingId, newRecordingId, why, this.now()]);
    }));
    await this.deleteTrace(projectId, oldRecordingId);
  }

  async notes(projectId: string, flowId: string): Promise<readonly { recordingId: string; replacedBy: string; reason: string; at: number }[]> {
    const rows = await this.withDatabase(projectId, (sql) => sql.all<NoteRow>(
      "select recording_id, replaced_by, reason, at_ms from automation_flow_recording_notes where flow_id = ? order by at_ms, recording_id",
      [flowId]
    ));
    return Object.freeze(rows.map((row) => Object.freeze({ recordingId: row.recording_id, replacedBy: row.replaced_by, reason: row.reason, at: row.at_ms })));
  }

  /** The project's persisted trace store, opened for each operation and sealed with the protection configured then. */
  private traceStore(projectId: string): AutomationStudioGatewayTraceProjectStore {
    return new AutomationStudioGatewayTraceProjectStore({ pool: this.pool, projectId, protection: this.protection });
  }

  /** Copies the recording's trace in under its id; a copy that fails part way is removed before the failure is raised. */
  private async copyTrace(projectId: string, recording: AutomationStudioFlowRecording, recordingId: string): Promise<void> {
    try {
      const copied = await AutomationStudioFlowRecordingTraces.traceOf(recording, { asTraceId: recordingId, into: this.traceStore(projectId) });
      if (copied === undefined) throw new Error(`Recording ${recordingId} carries no trace, so there is nothing to keep (only a recording an attempt made, or one listed, can be saved).`);
    } catch (error) {
      try {
        await this.deleteTrace(projectId, recordingId);
      } catch (cleanup) {
        throw new AggregateError([error, cleanup], `Recording ${recordingId} could not be saved, and its part-written trace could not be removed.`, { cause: error });
      }
      throw error;
    }
  }

  /** Removes whatever is held under `traceId` -- a whole trace, or the part a failed copy wrote -- and nothing when nothing is. */
  private async deleteTrace(projectId: string, traceId: string): Promise<void> {
    const protection = this.protection();
    // Opened first: its open brings the trace tables into being, which the presence read needs.
    const store = await AutomationStudioProjectGatewayTraceStore.open({ pool: this.pool, projectId, ...(protection === undefined ? {} : { protection }) });
    try {
      const held = await this.withDatabase(projectId, (sql) => sql.get<{ present: number }>(TRACE_PRESENT, [traceId, traceId, traceId]));
      if (held?.present === 1) await store.deleteTrace(traceId);
    } finally {
      await store.close();
    }
  }

  private async withDatabase<T>(projectId: string, operation: (sql: AutomationStudioProjectDatabase) => Promise<T>): Promise<T> {
    const lease = await this.pool.acquire(projectId);
    try {
      await new AutomationStudioSchemaMigrationRunner({ database: lease.database, migrations: MIGRATIONS }).migrate();
      return await operation(lease.database);
    } finally {
      await lease.release();
    }
  }
}
