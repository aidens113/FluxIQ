import type { AutomationStudioSqlExecutor } from "../database.ts";
import { AUTOMATION_STUDIO_COMMAND_MISFILED_CLAIM_SQL } from "./misfiled-claim.ts";

/** The tables whose every row answers a claim. */
const HISTORY_TABLES = ["gateway_command_receipts", "gateway_command_unknowns", "gateway_command_unsent_refusals"] as const;

/** A mutation row that is one of the ledger's, by any of the three marks one carries. */
const LEDGER_MUTATION = "(owner_kind = 'gateway_command' or operation_kind like 'gateway_command.%' or mutation_id like 'command.%')";
/** Such a row written as Core writes one: `<command id>.<operation>`, owned by its command, of that operation, with a request digest. */
const WELL_FORMED = `(instr(cast(mutation_id as blob), x'00') = 0 and instr(cast(request_digest as blob), x'00') = 0
  and substr(mutation_id, 1, 8) = 'command.' and substr(mutation_id, 9, 64) not glob '*[^a-f0-9]*' and length(substr(mutation_id, 9, 64)) = 64
  and substr(mutation_id, 73) in ('.claim', '.receipt', '.unknown', '.unsent_refusal')
  and owner_kind = 'gateway_command' and owner_id = substr(mutation_id, 1, 72) and operation_kind = 'gateway_command' || substr(mutation_id, 73)
  and length(request_digest) = 71 and substr(request_digest, 1, 7) = 'sha256:' and substr(request_digest, 8) not glob '*[^a-f0-9]*')`;
/** Such a row's outcome: committed, or failed with a readable error and no response. */
const SETTLED = "(status = 'committed' or (status = 'failed' and response_json is null and typeof(error_json) = 'text' and length(cast(error_json as blob)) <= 8192))";

/**
 * Refuses a project whose command history does not hold together: what a run's claims are judged by is the whole
 * history, since a claim that was lost, or filed under another run, is a command that could be sent twice. Every claim
 * is filed as its own record says, in this project; every receipt, unknown and refusal, and every committed mutation,
 * still has its claim; every mutation is one Core could have written. Asked of the database in sets, so it reads the
 * whole history however long it is, and nothing is counted.
 */
export async function assertAutomationStudioCommandHistory(sql: AutomationStudioSqlExecutor, projectId: string): Promise<void> {
  if (await sql.get(`select command_id from gateway_command_claims where ${AUTOMATION_STUDIO_COMMAND_MISFILED_CLAIM_SQL} limit 1`)) throw new Error("command_ledger.corrupt_claim_key");
  if (await sql.get("select command_id from gateway_command_claims where json_extract(claim_json, '$.binding.projectId') is not ? limit 1", [projectId])) throw new Error("command_ledger.project_conflict");
  for (const table of HISTORY_TABLES) {
    if (await sql.get(`select command_id from ${table} where not exists (select 1 from gateway_command_claims claim where claim.command_id = ${table}.command_id) limit 1`)) throw new Error("command_ledger.orphan_history");
  }
  if (await sql.get(`select mutation_id from mutation_records where ${LEDGER_MUTATION} and (${WELL_FORMED}) is not 1 limit 1`)) throw new Error("command_ledger.invalid_mutation_inventory");
  if (await sql.get(`select mutation_id from mutation_records where ${LEDGER_MUTATION} and ${SETTLED} is not 1 limit 1`)) throw new Error("command_ledger.invalid_mutation_status");
  if (await sql.get(`select mutation_id from mutation_records where ${LEDGER_MUTATION} and status = 'committed' and not exists (select 1 from gateway_command_claims claim where claim.command_id = mutation_records.owner_id) limit 1`)) throw new Error("command_ledger.orphan_mutation");
}
