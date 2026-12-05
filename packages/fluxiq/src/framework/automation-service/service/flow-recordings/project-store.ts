// A Flow's recordings kept in its project's database (t1114 B10a; user, 2026-11-30: every
// exploration and repair run is added to its Flow's recordings; a replaced one is deleted with
// the reason noted on the Flow).
//
// - **The trace is the record.** Saving copies the recording's gateway trace, closed, into the
//   project's persisted trace store, sealed with the project's content protection as every trace
//   there is. That store keeps event bodies as content-defined chunks stored once per project, so a
//   state two recordings share is stored once. A row then names the recording: its Flow, attempt,
//   when, how it was made, where it began, how much of its attempt it holds and the trace that holds it.
// - **Operations are read from the trace**, never stored beside it, so they stay as sealed as it.
// - **Saving a recording that is kept** puts it in place of what was kept of it (an attempt that
//   waited and was carried on has one recording, its segments joined), until it was whole, which is
//   final. The new trace is written beside the old one and the row moved to it in one step, so a Core
//   that dies between loses nothing. A copy that fails part way is removed, and so is one left by a
//   Core that died in it, so a retry starts clean.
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
import { automationStudioGatewayTraceClosedCopy, AutomationStudioGatewayTraceRecordingInputs } from "../../../../runtime/recording/gateway-trace/attempt-recording/index.ts";
import type { AutomationStudioFlowRecording, AutomationStudioFlowRecordings, AutomationStudioFlowRecordingWay } from "./offline-input.ts";
import { automationStudioFlowRecordingChecked } from "./recording-check.ts";
import { AUTOMATION_STUDIO_FLOW_RECORDINGS_MIGRATION } from "./schema.ts";
import { automationStudioFlowRecordingTraceOperations } from "./trace-operations.ts";
import { AutomationStudioFlowRecordingTraces } from "./trace-source.ts";
import { AUTOMATION_STUDIO_FLOW_RECORDINGS_WAY_MIGRATION } from "./way-schema.ts";

type RecordingRow = { recording_id: string; attempt_id: string; at_ms: number; route: "explore" | "repair"; place: string; way: AutomationStudioFlowRecordingWay; trace_id: string };
type NoteRow = { recording_id: string; replaced_by: string; reason: string; at_ms: number };

const ROW = "recording_id, attempt_id, at_ms, route, place, way, trace_id";
const HELD = (table: string): string => `select trace_id from ${table} where trace_id = ? or trace_id glob ? || ':v[0-9]*'`;
/** Every trace anything of a recording is held under, its manifest, an event or an artifact: the recording's own id, or one it was written to again (`:v2`, `:v3`). */
const TRACES_HELD = ["client_gateway_traces", "client_gateway_trace_events", "client_gateway_trace_artifacts"].map(HELD).join(" union ");

const MIGRATIONS = automationStudioSchemaMigrationOrder(AUTOMATION_STUDIO_PROJECT_ADMINISTRATION_MIGRATIONS, [AUTOMATION_STUDIO_FLOW_RECORDINGS_MIGRATION, AUTOMATION_STUDIO_FLOW_RECORDINGS_WAY_MIGRATION]);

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
      `select ${ROW} from automation_flow_recordings where flow_id = ? order by at_ms, recording_id`,
      [flowId]
    ));
    const recordings: AutomationStudioFlowRecording[] = [];
    for (const row of rows) recordings.push(await this.recordingOf(projectId, row));
    return Object.freeze(recordings);
  }

  async ofAttempt(projectId: string, flowId: string, attemptId: string): Promise<AutomationStudioFlowRecording | undefined> {
    const row = await this.withDatabase(projectId, (sql) => sql.get<RecordingRow>(`select ${ROW} from automation_flow_recordings where flow_id = ? and attempt_id = ? order by at_ms, recording_id limit 1`, [flowId, attemptId]));
    return row === undefined ? undefined : await this.recordingOf(projectId, row);
  }

  async save(projectId: string, flowId: string, recording: AutomationStudioFlowRecording): Promise<void> {
    const checked = automationStudioFlowRecordingChecked(recording);
    const kept = await this.withDatabase(projectId, (sql) => sql.get<{ way: AutomationStudioFlowRecordingWay; trace_id: string }>("select way, trace_id from automation_flow_recordings where flow_id = ? and recording_id = ?", [flowId, checked.recordingId]));
    if (kept?.way === "whole") return;
    const traceId = kept === undefined ? checked.recordingId : nextTraceId(checked.recordingId, kept.trace_id);
    // What a Core that died writing this very trace left of it.
    await this.deleteTraces(projectId, [traceId]);
    await this.copyTrace(projectId, recording, traceId);
    await this.withDatabase(projectId, (sql) => sql.run(
      `insert into automation_flow_recordings (flow_id, recording_id, attempt_id, at_ms, route, place, way, trace_id) values (?, ?, ?, ?, ?, ?, ?, ?)
       on conflict (flow_id, recording_id) do update set attempt_id = excluded.attempt_id, route = excluded.route, way = excluded.way, trace_id = excluded.trace_id`,
      [flowId, checked.recordingId, checked.attemptId, checked.at, checked.route, checked.place, checked.way, traceId]
    ));
    if (kept !== undefined) await this.deleteTraces(projectId, (await this.tracesHeld(projectId, checked.recordingId)).filter((each) => each !== traceId));
  }

  async mark(projectId: string, flowId: string, recordingId: string, way: AutomationStudioFlowRecordingWay): Promise<void> {
    await this.withDatabase(projectId, (sql) => sql.run("update automation_flow_recordings set way = ? where flow_id = ? and recording_id = ? and way <> 'whole'", [way, flowId, recordingId]));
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
    await this.deleteTraces(projectId, await this.tracesHeld(projectId, oldRecordingId));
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

  /** A kept recording: what its row says, the operations its trace sent, and that trace's reader. */
  private async recordingOf(projectId: string, row: RecordingRow): Promise<AutomationStudioFlowRecording> {
    const traces = this.traceStore(projectId);
    const operations = automationStudioFlowRecordingTraceOperations(await traces.readEventRange(row.trace_id, 1, Number.MAX_SAFE_INTEGER));
    const inputs = AutomationStudioGatewayTraceRecordingInputs.fromManifest(await traces.readManifest(row.trace_id));
    const recording = { recordingId: row.recording_id, attemptId: row.attempt_id, at: row.at_ms, route: row.route, place: row.place, way: row.way, operations, ...(inputs === undefined ? {} : { inputs }) };
    return AutomationStudioFlowRecordingTraces.attach(recording, async (options) => {
      if (options?.into === undefined && options?.asTraceId === undefined) return { store: traces, traceId: row.trace_id };
      const asTraceId = options.asTraceId ?? row.trace_id;
      return { store: await automationStudioGatewayTraceClosedCopy({ store: traces, traceId: row.trace_id, asTraceId, now: this.now, ...(options.into === undefined ? {} : { into: options.into }) }), traceId: asTraceId };
    });
  }

  /** Copies the recording's trace in under `traceId`; a copy that fails part way is removed before the failure is raised. */
  private async copyTrace(projectId: string, recording: AutomationStudioFlowRecording, traceId: string): Promise<void> {
    const { recordingId } = recording;
    try {
      const copied = await AutomationStudioFlowRecordingTraces.traceOf(recording, { asTraceId: traceId, into: this.traceStore(projectId) });
      if (copied === undefined) throw new Error(`Recording ${recordingId} carries no trace, so there is nothing to keep (only a recording an attempt made, or one listed, can be saved).`);
    } catch (error) {
      try {
        await this.deleteTraces(projectId, [traceId]);
      } catch (cleanup) {
        throw new AggregateError([error, cleanup], `Recording ${recordingId} could not be saved, and its part-written trace could not be removed.`, { cause: error });
      }
      throw error;
    }
  }

  /** Every trace anything of the recording is held under. */
  private async tracesHeld(projectId: string, recordingId: string): Promise<readonly string[]> {
    return await this.withTraces(projectId, async () => await this.withDatabase(projectId, async (sql) => (await sql.all<{ trace_id: string }>(TRACES_HELD, Array.from({ length: 6 }, () => recordingId))).map((row) => row.trace_id)));
  }

  /** Removes whatever is held under each trace id -- a whole trace, or the part a failed copy wrote -- and nothing when nothing is. */
  private async deleteTraces(projectId: string, traceIds: readonly string[]): Promise<void> {
    if (traceIds.length === 0) return;
    await this.withTraces(projectId, async (store) => {
      for (const traceId of traceIds) {
        const held = await this.withDatabase(projectId, (sql) => sql.all<{ trace_id: string }>(TRACES_HELD, Array.from({ length: 6 }, () => traceId)));
        if (held.some((row) => row.trace_id === traceId)) await store.deleteTrace(traceId);
      }
    });
  }

  /** The project's trace store itself, whose open brings the trace tables into being, which every read of them needs. */
  private async withTraces<T>(projectId: string, work: (store: AutomationStudioProjectGatewayTraceStore) => Promise<T>): Promise<T> {
    const protection = this.protection();
    const store = await AutomationStudioProjectGatewayTraceStore.open({ pool: this.pool, projectId, ...(protection === undefined ? {} : { protection }) });
    try {
      return await work(store);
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

/** The trace a recording is written to next, after the one its row names. */
function nextTraceId(recordingId: string, traceId: string): string {
  const version = /:v(\d+)$/u.exec(traceId.slice(recordingId.length))?.[1];
  return `${recordingId}:v${(version === undefined ? 1 : Number(version)) + 1}`;
}
