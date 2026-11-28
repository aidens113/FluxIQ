import type { AutomationStudioSchemaMigration } from "../../schema-migrations.ts";
import { foreignKeyGuards } from "../schema-guards/index.ts";

/** Source lineage outlives replacement or deletion of derived dataset batches. */
export const AUTOMATION_STUDIO_PROJECT_DATASET_SOURCE_MIGRATION: AutomationStudioSchemaMigration = {
  id: "0043_dataset_source_lineage",
  statements: [
    "alter table run_dataset_batches add column source_json text",
    "alter table run_datasets add column source_state text not null default 'legacy_unknown'",
    "alter table run_datasets add column source_capture_count integer not null default 0",
    `create table run_dataset_source_archive (
      run_id text not null,
      dataset_id text not null,
      batch_key text not null,
      source_digest text not null,
      source_json text not null,
      created_at_ms integer not null,
      primary key (run_id, dataset_id, batch_key, source_digest)
    )`,
    ...foreignKeyGuards("run_dataset_source_archive", "run_id", "runtime_runs", "run_id", false),
    "create trigger run_dataset_source_archive_run_delete after delete on runtime_runs begin delete from run_dataset_source_archive where run_id = old.run_id; end"
  ]
};
