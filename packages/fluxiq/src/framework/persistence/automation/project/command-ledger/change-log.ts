import type { AutomationStudioSqlExecutor } from "../database.ts";

/** The order of the next change in the project: each later than every one before it. */
const NEXT = "(select coalesce(max(change), 0) + 1 from gateway_command_changes)";
const OPERATIONS = ["insert", "update", "delete"] as const;

/** Notes that the stored rows of one command changed, for the run its claim is filed under. `from` selects that run and the command, and has a `where`. */
const noted = (from: string): string => `insert into gateway_command_changes (run_id, command_id, change) select filed.run_id, filed.command_id, ${NEXT} from (${from}) filed where filed.run_id is not null on conflict (run_id, command_id) do update set change = excluded.change`;
/** The rows a statement wrote or removed, as a trigger names them. */
const sides = (operation: (typeof OPERATIONS)[number]): string[] => operation === "insert" ? ["new"] : operation === "delete" ? ["old"] : ["old", "new"];
const trigger = (table: string, operation: (typeof OPERATIONS)[number], from: (side: string) => string): string => `create trigger ${table}_${operation}_changes_ledger after ${operation} on ${table} begin ${sides(operation).map((side) => `${noted(from(side))};`).join(" ")} end`;
/** A command's run, by its claim: none yet while its claim is not written. */
const byClaim = (commandId: string): string => `select claim.filed_run_id as run_id, claim.command_id as command_id from gateway_command_claims claim where claim.command_id = ${commandId}`;

/**
 * What lets a run's next command be judged by what changed and not by everything the run ever sent (t1131 finding 10):
 * every write to a row of the ledger, by any process and any statement, gives its command the next place in one order.
 * One row a command, so it is as long as the claims are. The database writes it, so a process of an earlier build does too.
 */
export const AUTOMATION_STUDIO_COMMAND_CHANGE_LOG_STATEMENTS: readonly string[] = [
  "create table gateway_command_changes (run_id text not null, command_id text not null, change integer not null, primary key (run_id, command_id)) without rowid",
  "create unique index gateway_command_changes_order_idx on gateway_command_changes (change)",
  "create index gateway_command_changes_run_idx on gateway_command_changes (run_id, change)",
  ...OPERATIONS.map((operation) => trigger("gateway_command_claims", operation, (side) => `select ${side}.filed_run_id as run_id, ${side}.command_id as command_id where true`)),
  ...["gateway_command_receipts", "gateway_command_unknowns", "gateway_command_unsent_refusals"].flatMap((table) => OPERATIONS.map((operation) => trigger(table, operation, (side) => byClaim(`${side}.command_id`)))),
  // A mutation is a command's by its id, `<command id>.<operation>`; every other mutation of the project passes by on its first letters.
  ...OPERATIONS.map((operation) => trigger("mutation_records", operation, (side) => `${byClaim(`substr(${side}.mutation_id, 1, 72)`)} and substr(${side}.mutation_id, 1, 8) = 'command.'`))
];

/** The latest change in the project, 0 with none. */
export async function automationStudioCommandChangesHead(sql: AutomationStudioSqlExecutor): Promise<number> {
  return (await sql.get<{ head: number | null }>("select max(change) as head from gateway_command_changes"))?.head ?? 0;
}

/** The run's commands whose rows changed after `seen`, in the order they did. */
export async function automationStudioCommandRunChanges(sql: AutomationStudioSqlExecutor, runId: string, seen: number): Promise<{ commandId: string; change: number }[]> {
  return await sql.all("select command_id as commandId, change from gateway_command_changes where run_id = ? and change > ? order by change", [runId, seen]);
}
