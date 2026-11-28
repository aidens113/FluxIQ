import type { AutomationStudioDatasetCaptureChunk } from "@fluxiq/contracts/records";
import type { DatasetCaptureStoredChunk } from "./stored-chunk.ts";

export function datasetCaptureChunkFromRow(row: DatasetCaptureStoredChunk): AutomationStudioDatasetCaptureChunk {
  if (row.final_part !== 0 && row.final_part !== 1) throw new Error("capture.framing_corrupt");
  return { captureId: row.capture_id, sequence: row.sequence, recordIndex: row.record_index, partIndex: row.part_index, finalPart: row.final_part === 1, bytesBase64: row.bytes_base64, digest: row.digest };
}
