import { createHash } from "node:crypto";
import { serializeAutomationStudioRecordJson, type AutomationStudioRecordSourceLineage } from "@fluxiq/contracts/records";
import type { AutomationStudioSqlExecutor } from "../database.ts";

/** An immutable lineage version remains after its derived batch is replaced or discarded. */
export async function archiveAutomationStudioRunDatasetSource(sql: AutomationStudioSqlExecutor, input: { runId: string; datasetId: string; batchKey: string; source: AutomationStudioRecordSourceLineage; now: number }): Promise<string> {
  const json = serializeAutomationStudioRecordJson(input.source, true);
  const digest = createHash("sha256").update(json).digest("hex");
  await sql.run("insert or ignore into run_dataset_source_archive (run_id, dataset_id, batch_key, source_digest, source_json, created_at_ms) values (?, ?, ?, ?, ?, ?)", [input.runId, input.datasetId, input.batchKey, digest, json, input.now]);
  return json;
}
