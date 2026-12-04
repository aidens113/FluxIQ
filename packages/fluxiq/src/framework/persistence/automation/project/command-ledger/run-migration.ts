import type { AutomationStudioSchemaMigration } from "../../schema-migrations.ts";
import { AUTOMATION_STUDIO_COMMAND_CHANGE_LOG_STATEMENTS } from "./change-log.ts";
import { AUTOMATION_STUDIO_COMMAND_LEDGER_MUTATION_SQL as MUTATION } from "./ledger-mutation.ts";
import { AUTOMATION_STUDIO_COMMAND_MISFILED_CLAIM_SQL } from "./misfiled-claim.ts";

/** The run a claim's own record names, none where it cannot be read. */
const RECORD_RUN = "case when json_valid(claim_json) and json_type(claim_json, '$.binding.runId') = 'text' then json_extract(claim_json, '$.binding.runId') end";

/**
 * What lets a run's claim be judged without reading every other run's (t1131): each claim's run, indexed; the claims
 * and the ledger's mutations Core could not have written, each held by an index of its own, empty in a sound ledger;
 * each claim's project; the ledger's committed mutations by the command that owns them; and which commands' rows
 * changed, in order (`./change-log.ts`), so a run's next claim reads those and not its every command.
 *
 * A claim is filed by its run column, and by its record's run where a process of an earlier build wrote it with none:
 * such a claim holds its run as any other does, and stops no run but its own.
 */
export const AUTOMATION_STUDIO_COMMAND_RUN_MIGRATION: AutomationStudioSchemaMigration = {
  id: "0046_gateway_command_runs_v1",
  statements: [
    "alter table gateway_command_claims add column run_id text",
    `update gateway_command_claims set run_id = ${RECORD_RUN}`,
    `alter table gateway_command_claims add column filed_run_id text generated always as (coalesce(run_id, ${RECORD_RUN})) virtual`,
    "alter table gateway_command_claims add column project_id generated always as (case when json_valid(claim_json) then json_extract(claim_json, '$.binding.projectId') end) virtual",
    "create index gateway_command_claims_run_idx on gateway_command_claims (filed_run_id, command_id)",
    "create index gateway_command_claims_project_idx on gateway_command_claims (project_id)",
    `create index gateway_command_claims_misfiled_idx on gateway_command_claims (command_id) where ${AUTOMATION_STUDIO_COMMAND_MISFILED_CLAIM_SQL}`,
    `create index mutation_records_ledger_unsound_idx on mutation_records (mutation_id) where ${MUTATION.unsound}`,
    `create index mutation_records_ledger_owner_idx on mutation_records (owner_id) where ${MUTATION.committed}`,
    ...AUTOMATION_STUDIO_COMMAND_CHANGE_LOG_STATEMENTS
  ]
};
