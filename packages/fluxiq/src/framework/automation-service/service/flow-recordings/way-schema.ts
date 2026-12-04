// How much of its attempt each kept recording holds, and the trace it is kept in (t1138). An attempt
// that waited and was carried on has one recording, which each time it goes on is written again, whole,
// as a trace of its own, and the row then names that one: a Core that dies between leaves the row on the
// trace it had. A row from before this kept its recording under the recording's own id.
import type { AutomationStudioSchemaMigration } from "../../../persistence/automation/index.ts";

export const AUTOMATION_STUDIO_FLOW_RECORDINGS_WAY_MIGRATION: AutomationStudioSchemaMigration = Object.freeze({
  id: "0045_flow_recordings_way",
  statements: Object.freeze([
    "alter table automation_flow_recordings add column way text not null default 'whole' check (way in ('whole', 'part', 'cut'))",
    "alter table automation_flow_recordings add column trace_id text not null default ''",
    "update automation_flow_recordings set trace_id = recording_id",
    "create index if not exists automation_flow_recordings_attempt_idx on automation_flow_recordings (flow_id, attempt_id)"
  ])
});
