import type { AutomationStudioDatasetCaptureChunk } from "@fluxiq/contracts/records";
import type { AutomationStudioProjectDatabase } from "../database.ts";
import type { DatasetCaptureRow } from "./row.ts";
import type { DatasetCaptureStoredChunk } from "./stored-chunk.ts";
import { datasetCaptureChunkFromRow } from "./chunk-from-row.ts";
import { validatedDatasetCaptureChunk } from "./validated-chunk.ts";

/** Reads the head's committed snapshot, including explicit partial-record bytes on an unfinished capture. */
export async function* readDatasetCaptureChunks(database: AutomationStudioProjectDatabase, head: DatasetCaptureRow, afterSequence: number): AsyncGenerator<AutomationStudioDatasetCaptureChunk> {
  if (!Number.isSafeInteger(afterSequence) || afterSequence < -1 || afterSequence >= head.chunk_count && afterSequence !== -1) throw new TypeError("capture.invalid_cursor");
  let next = afterSequence + 1;
  while (next < head.chunk_count) {
    const page = await database.all<DatasetCaptureStoredChunk>("select * from dataset_capture_chunks where capture_id = ? and sequence >= ? and sequence < ? order by sequence limit 128", [head.capture_id, next, head.chunk_count]);
    if (!page.length) throw new Error("capture.chunk_missing");
    for (const stored of page) {
      if (stored.sequence !== next) throw new Error("capture.chunk_missing");
      const checked = validatedDatasetCaptureChunk(datasetCaptureChunkFromRow(stored));
      next += 1;
      yield checked.chunk;
    }
  }
}
