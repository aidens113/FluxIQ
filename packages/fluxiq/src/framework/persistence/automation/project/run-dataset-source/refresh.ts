import type { AutomationStudioRecordSourceLineage } from "@fluxiq/contracts/records";
import type { AutomationStudioSqlExecutor } from "../database.ts";
import { readAutomationStudioRunDatasetSource } from "./read.ts";

/** Summaries describe current batches; archived source versions remain independent. */
export async function refreshAutomationStudioRunDatasetSource(sql: AutomationStudioSqlExecutor, runId: string, datasetId: string): Promise<void> {
  const rows = await sql.all<{ source_json: string | null }>("select source_json from run_dataset_batches where run_id = ? and dataset_id = ?", [runId, datasetId]);
  const sources = rows.map((row) => readAutomationStudioRunDatasetSource(row.source_json));
  const states: AutomationStudioRecordSourceLineage["sourceState"][] = ["failed", "incomplete", "legacy_unknown"];
  const state = states.find((candidate) => sources.some((source) => source.sourceState === candidate)) ?? (sources.length ? "complete" : "legacy_unknown");
  const count = new Set(sources.flatMap((source) => source.datasetCaptures.map((receipt) => receipt.captureId))).size;
  await sql.run("update run_datasets set source_state = ?, source_capture_count = ? where run_id = ? and dataset_id = ?", [state, count, runId, datasetId]);
}
