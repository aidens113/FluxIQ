import type { AutomationStudioSqlExecutor } from "../database.ts";
import { AUTOMATION_STUDIO_COMMAND_LEDGER_MUTATION_SQL as MUTATION } from "./ledger-mutation.ts";
import { AUTOMATION_STUDIO_COMMAND_MISFILED_CLAIM_SQL } from "./misfiled-claim.ts";

/** The tables whose every row answers a claim. */
const HISTORY_TABLES = ["gateway_command_receipts", "gateway_command_unknowns", "gateway_command_unsent_refusals"] as const;

/**
 * Refuses a project holding a ledger row Core could not have written: a claim filed as its own record does not say, or
 * of another project, or a mutation with a key, an owner, a digest or an outcome Core never gives one. Asked before
 * every claim, of indexes that hold those rows alone, so it costs the same however long the history is.
 */
export async function assertAutomationStudioCommandRows(sql: AutomationStudioSqlExecutor, projectId: string): Promise<void> {
  if (await sql.get(`select command_id from gateway_command_claims where ${AUTOMATION_STUDIO_COMMAND_MISFILED_CLAIM_SQL} limit 1`)) throw new Error("command_ledger.corrupt_claim_key");
  for (const foreign of ["project_id < ?1", "project_id > ?1", "project_id is null"]) {
    if (await sql.get(`select command_id from gateway_command_claims where ${foreign} limit 1`, foreign.includes("?1") ? [projectId] : [])) throw new Error("command_ledger.project_conflict");
  }
  const unsound = await sql.get<{ formed: number }>(`select (${MUTATION.wellFormed}) is 1 as formed from mutation_records where ${MUTATION.unsound} limit 1`);
  if (unsound) throw new Error(unsound.formed ? "command_ledger.invalid_mutation_status" : "command_ledger.invalid_mutation_inventory");
}

/**
 * Refuses a project whose command history does not hold together: what a run's claims are judged by is the whole
 * history, since a claim that was lost, or filed under another run, is a command that could be sent twice. Beside the
 * rows above, every receipt, unknown and refusal, and every committed mutation, still has its claim. Asked of the
 * database in sets, so it reads the whole history however long it is, and nothing is counted: so it is asked once, by
 * the first run a store admits or reads, and what a claim asks after that is `assertAutomationStudioCommandRows`, its
 * own run's records and the claims its own admission already made.
 */
export async function assertAutomationStudioCommandHistory(sql: AutomationStudioSqlExecutor, projectId: string): Promise<void> {
  await assertAutomationStudioCommandRows(sql, projectId);
  for (const table of HISTORY_TABLES) {
    if (await sql.get(`select command_id from ${table} where not exists (select 1 from gateway_command_claims claim where claim.command_id = ${table}.command_id) limit 1`)) throw new Error("command_ledger.orphan_history");
  }
  if (await sql.get(`select owner_id from mutation_records indexed by mutation_records_ledger_owner_idx where ${MUTATION.committed} and not exists (select 1 from gateway_command_claims claim where claim.command_id = mutation_records.owner_id) limit 1`)) throw new Error("command_ledger.orphan_mutation");
}
