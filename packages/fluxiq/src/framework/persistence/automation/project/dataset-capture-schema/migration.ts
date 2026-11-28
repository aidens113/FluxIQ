import type { AutomationStudioSchemaMigration } from "../../schema-migrations.ts";
import { foreignKeyGuards } from "../schema/foreign-key-guards.ts";

/** Immutable originals are independent of typed answer datasets and their replacement lifecycle. */
export const AUTOMATION_STUDIO_PROJECT_DATASET_CAPTURE_MIGRATION: AutomationStudioSchemaMigration = {
  id: "0042_dataset_captures",
  statements: [
    `create table dataset_captures (
      capture_id text primary key,
      dataset_id text not null,
      scope_key text not null,
      run_id text,
      source_key text not null,
      schema_key text not null,
      media_type text not null check (media_type = 'application/json'),
      state text not null check (state in ('writing', 'complete', 'incomplete', 'failed')),
      record_count integer not null default 0 check (record_count >= 0),
      byte_count integer not null default 0 check (byte_count >= 0),
      chunk_count integer not null default 0 check (chunk_count >= 0),
      next_part_index integer not null default 0 check (next_part_index >= 0),
      open_record_bytes integer not null default 0 check (open_record_bytes >= 0),
      digest text,
      exclusions_json text not null default '{"count":0,"reasons":[]}',
      issues_json text not null default '[]',
      created_at_ms integer not null,
      updated_at_ms integer not null
    )`,
    `create table dataset_capture_chunks (
      capture_id text not null,
      sequence integer not null check (sequence >= 0),
      record_index integer not null check (record_index >= 0),
      part_index integer not null check (part_index >= 0),
      final_part integer not null check (final_part in (0, 1)),
      bytes_base64 text not null,
      digest text not null,
      primary key (capture_id, sequence)
    )`,
    "create index dataset_captures_scope_idx on dataset_captures (scope_key, state, capture_id)",
    "create index dataset_captures_run_idx on dataset_captures (run_id, capture_id)",
    ...foreignKeyGuards("dataset_captures", "run_id", "runtime_runs", "run_id"),
    ...foreignKeyGuards("dataset_capture_chunks", "capture_id", "dataset_captures", "capture_id", false),
    "create trigger dataset_capture_chunks_delete after delete on dataset_captures begin delete from dataset_capture_chunks where capture_id = old.capture_id; end",
    "create trigger dataset_captures_run_delete after delete on runtime_runs begin delete from dataset_captures where run_id = old.run_id; end"
  ]
};
