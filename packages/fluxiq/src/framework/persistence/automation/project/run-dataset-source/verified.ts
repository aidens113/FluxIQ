import { parseAutomationStudioRecordSelection, serializeAutomationStudioRecordJson, type AutomationStudioRecordSourceLineage } from "@fluxiq/contracts/records";
import type { AutomationStudioSqlExecutor } from "../database.ts";

type Stored = { dataset_id: string; state: string; record_count: number; byte_count: number; chunk_count: number; digest: string | null; exclusions_json: string; issues_json: string };

/** Verify source receipts inside the same project transaction before publishing lineage. */
export async function verifiedAutomationStudioRunDatasetSource(sql: AutomationStudioSqlExecutor, value: AutomationStudioRecordSourceLineage | undefined): Promise<AutomationStudioRecordSourceLineage> {
  if (value === undefined) return { datasetCaptures: [], sourceState: "legacy_unknown" };
  value = JSON.parse(serializeAutomationStudioRecordJson(value, true)) as AutomationStudioRecordSourceLineage;
  const refuse = (): never => { throw new Error("dataset.source_invalid"); };
  if (!value || typeof value !== "object" || Object.keys(value).some((key) => !["datasetCaptures", "recordsCapture", "sourceState", "selection"].includes(key))
    || !["complete", "incomplete", "failed", "legacy_unknown"].includes(value.sourceState) || !Array.isArray(value.datasetCaptures)) return refuse();
  const ids = new Set<string>();
  for (const receipt of value.datasetCaptures) {
    if (!receipt || receipt.version !== 1 || typeof receipt.captureId !== "string" || ids.has(receipt.captureId)
      || Object.keys(receipt).some((key) => !["version", "captureId", "datasetId", "state", "recordCount", "byteCount", "chunkCount", "digest", "exclusions", "issues"].includes(key))) return refuse();
    ids.add(receipt.captureId);
    const stored = await sql.get<Stored>("select dataset_id, state, record_count, byte_count, chunk_count, digest, exclusions_json, issues_json from dataset_captures where capture_id = ?", [receipt.captureId]);
    if (!stored || stored.state === "writing" || stored.dataset_id !== receipt.datasetId || stored.state !== receipt.state
      || stored.record_count !== receipt.recordCount || stored.byte_count !== receipt.byteCount || stored.chunk_count !== receipt.chunkCount || stored.digest !== (receipt.digest ?? null)
      || serializeAutomationStudioRecordJson(receipt.exclusions, true) !== serializeAutomationStudioRecordJson(JSON.parse(stored.exclusions_json), true)
      || serializeAutomationStudioRecordJson(receipt.issues, true) !== serializeAutomationStudioRecordJson(JSON.parse(stored.issues_json), true)) return refuse();
  }
  if (value.sourceState === "complete" && (!ids.size || value.datasetCaptures.some((receipt) => receipt.state !== "complete"))) return refuse();
  if (value.sourceState !== "failed" && value.datasetCaptures.some((receipt) => receipt.state === "failed")) return refuse();
  const ref = value.recordsCapture;
  if (ref !== undefined && (ref.version !== 1 || Object.keys(ref).some((key) => !["version", "captureId", "datasetId"].includes(key))
    || !value.datasetCaptures.some((receipt) => receipt.captureId === ref.captureId && receipt.datasetId === ref.datasetId))) return refuse();
  const source: AutomationStudioRecordSourceLineage = { datasetCaptures: value.datasetCaptures, sourceState: value.sourceState };
  if (ref !== undefined) source.recordsCapture = ref;
  if (value.selection !== undefined) {
    const parsed = parseAutomationStudioRecordSelection(value.selection);
    if (!parsed.ok) return refuse();
    source.selection = parsed.selection;
  }
  return source;
}
