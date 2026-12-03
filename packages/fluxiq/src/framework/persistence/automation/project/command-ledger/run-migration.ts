import type { AutomationStudioSchemaMigration } from "../../schema-migrations.ts";
import { AUTOMATION_STUDIO_COMMAND_MISFILED_CLAIM_SQL } from "./misfiled-claim.ts";

/**
 * Each claim's run beside its record, indexed, so a run reads its own claims however many the project holds (t1131).
 * The second index holds only the claims whose columns disagree with their own record -- none, in a sound ledger -- so
 * that one is found at once, whatever run it says it is of.
 */
export const AUTOMATION_STUDIO_COMMAND_RUN_MIGRATION: AutomationStudioSchemaMigration = {
  id: "0045_gateway_command_runs_v1",
  statements: [
    "alter table gateway_command_claims add column run_id text not null default ''",
    "update gateway_command_claims set run_id = json_extract(claim_json, '$.binding.runId') where json_valid(claim_json) and json_type(claim_json, '$.binding.runId') = 'text'",
    "create index gateway_command_claims_run_idx on gateway_command_claims (run_id, command_id)",
    `create index gateway_command_claims_misfiled_idx on gateway_command_claims (command_id) where ${AUTOMATION_STUDIO_COMMAND_MISFILED_CLAIM_SQL}`
  ]
};
