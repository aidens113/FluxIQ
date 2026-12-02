// The tables of a Flow's recordings in its project's database (t1114 B10a). One row per recording
// a Flow keeps, naming the persisted gateway trace that holds it (`client_gateway_traces`, under
// the recording's own id), and one row per recording replaced, with why and by which. The trace
// is the record; a row says only whose recording it is, where it began and how it was made.
import type { AutomationStudioSchemaMigration } from "../../../persistence/automation/index.ts";

export const AUTOMATION_STUDIO_FLOW_RECORDINGS_MIGRATION: AutomationStudioSchemaMigration = Object.freeze({
  id: "0044_flow_recordings",
  statements: Object.freeze([
    `create table if not exists automation_flow_recordings (
      flow_id text not null,
      recording_id text not null,
      attempt_id text not null,
      at_ms integer not null,
      route text not null check (route in ('explore', 'repair')),
      place text not null,
      primary key (flow_id, recording_id)
    )`,
    "create index if not exists automation_flow_recordings_order_idx on automation_flow_recordings (flow_id, at_ms, recording_id)",
    `create table if not exists automation_flow_recording_notes (
      flow_id text not null,
      recording_id text not null,
      replaced_by text not null,
      reason text not null,
      at_ms integer not null,
      primary key (flow_id, recording_id)
    )`
  ])
});
