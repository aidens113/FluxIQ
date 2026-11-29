import type { AutomationStudioDatasetCaptureReceipt } from "@fluxiq/contracts/records";
import type { DatasetCaptureRow } from "./row.ts";

/** An active or interrupted writer is always explicitly incomplete to readers. */
export function datasetCaptureReceipt(row: DatasetCaptureRow): AutomationStudioDatasetCaptureReceipt {
  return {
    version: 1,
    captureId: row.capture_id,
    datasetId: row.dataset_id,
    state: row.state === "writing" ? "incomplete" : row.state,
    recordCount: row.record_count,
    byteCount: row.byte_count,
    chunkCount: row.chunk_count,
    ...(row.digest === null ? {} : { digest: row.digest }),
    exclusions: JSON.parse(row.exclusions_json) as AutomationStudioDatasetCaptureReceipt["exclusions"],
    issues: row.state === "writing" ? ["capture.writing"] : JSON.parse(row.issues_json) as string[]
  };
}
