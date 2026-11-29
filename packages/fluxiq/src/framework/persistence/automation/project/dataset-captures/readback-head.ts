import { createHash } from "node:crypto";
import type { AutomationStudioSqlExecutor } from "../database.ts";
import type { DatasetCaptureRow } from "./row.ts";
import { datasetCaptureReceipt } from "./receipt.ts";
import { datasetCaptureIdentifier } from "./identifier.ts";
import type { DatasetCaptureReadbackHead } from "../dataset-capture-readback/index.ts";

type Head = DatasetCaptureRow & { run_id: string | null; source_key: string; schema_key: string; media_type: string; created_at_ms: number; updated_at_ms: number };

/** Uses the stored run/scope, not an API caller's label. No session identifier is disclosed. */
export async function readDatasetCaptureReadbackHead(sql: AutomationStudioSqlExecutor, captureId: string): Promise<DatasetCaptureReadbackHead> {
  datasetCaptureIdentifier(captureId);
  const row = await sql.get<Head>("select * from dataset_captures where capture_id = ?", [captureId]);
  if (!row) throw new Error("capture.not_found");
  const scope: unknown = JSON.parse(row.scope_key);
  if (!Array.isArray(scope) || scope.length !== 4 || scope[1] !== row.run_id || row.media_type !== "application/json") throw new Error("capture.scope_corrupt");
  for (let index = 0; index < scope.length; index += 1) if (index === 0 || scope[index] !== null) datasetCaptureIdentifier(scope[index]);
  const owner: DatasetCaptureReadbackHead["capture"]["owner"] = { runId: row.run_id };
  if (typeof scope[2] === "string") owner.nodeId = scope[2];
  if (typeof scope[3] === "string") owner.attemptId = scope[3];
  const capture: DatasetCaptureReadbackHead["capture"] = {
    receipt: datasetCaptureReceipt(row), owner,
    source: { sourceKey: row.source_key, schemaKey: row.schema_key, mediaType: "application/json", createdAt: row.created_at_ms, updatedAt: row.updated_at_ms }
  };
  const fingerprint = createHash("sha256").update(JSON.stringify([capture, row.scope_key, row.state, row.next_part_index, row.open_record_bytes])).digest("hex");
  return { capture, fingerprint };
}
