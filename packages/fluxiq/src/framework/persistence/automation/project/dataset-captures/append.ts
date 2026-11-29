import type { AutomationStudioDatasetCaptureChunk } from "@fluxiq/contracts/records";
import type { AutomationStudioSqlExecutor } from "../database.ts";
import type { DatasetCaptureRow } from "./row.ts";
import type { DatasetCaptureStoredChunk } from "./stored-chunk.ts";
import { datasetCaptureChunkFromRow } from "./chunk-from-row.ts";
import { datasetCaptureInteger } from "./integer.ts";
import { validatedDatasetCaptureChunk } from "./validated-chunk.ts";

// Flush sizes only bound transient SQL packaging, never the total source or a logical record.
const INSERT_PARTS = 128;
const INSERT_BYTES = 128 * 1024;

/** Append a bounded-memory iterable in one transaction; no record or capture is reconstructed. */
export async function appendDatasetCaptureChunks(sql: AutomationStudioSqlExecutor, head: DatasetCaptureRow, chunks: Iterable<AutomationStudioDatasetCaptureChunk> | AsyncIterable<AutomationStudioDatasetCaptureChunk>): Promise<{ nextSequence: number }> {
  let pending: AutomationStudioDatasetCaptureChunk[] = [];
  let pendingBytes = 0;
  const flush = async (): Promise<void> => {
    if (!pending.length) return;
    await sql.run(
      `insert into dataset_capture_chunks (capture_id, sequence, record_index, part_index, final_part, bytes_base64, digest)
       select ?, json_extract(value, '$.sequence'), json_extract(value, '$.recordIndex'), json_extract(value, '$.partIndex'), json_extract(value, '$.finalPart'), json_extract(value, '$.bytesBase64'), json_extract(value, '$.digest') from json_each(?)`,
      [head.capture_id, JSON.stringify(pending)]
    );
    pending = [];
    pendingBytes = 0;
  };
  let changed = false;
  for await (const input of chunks) {
    const { chunk, byteCount } = validatedDatasetCaptureChunk(input);
    if (chunk.captureId !== head.capture_id) throw new Error("capture.identity_mismatch");
    if (chunk.sequence < head.chunk_count) {
      await flush();
      const stored = await sql.get<DatasetCaptureStoredChunk>("select * from dataset_capture_chunks where capture_id = ? and sequence = ?", [head.capture_id, chunk.sequence]);
      if (!stored || !identical(datasetCaptureChunkFromRow(stored), chunk)) throw new Error("capture.chunk_conflict");
      continue;
    }
    if (head.state !== "writing") throw new Error("capture.immutable");
    if (chunk.sequence !== head.chunk_count) throw new Error("capture.sequence_gap");
    if (chunk.recordIndex !== head.record_count || chunk.partIndex !== head.next_part_index) throw new Error("capture.framing_gap");
    const recordBytes = datasetCaptureInteger(head.open_record_bytes + byteCount);
    if (chunk.finalPart && recordBytes === 0) throw new Error("capture.empty_record");
    head.chunk_count = datasetCaptureInteger(head.chunk_count + 1);
    head.byte_count = datasetCaptureInteger(head.byte_count + byteCount);
    head.record_count = datasetCaptureInteger(head.record_count + (chunk.finalPart ? 1 : 0));
    head.next_part_index = chunk.finalPart ? 0 : datasetCaptureInteger(head.next_part_index + 1);
    head.open_record_bytes = chunk.finalPart ? 0 : recordBytes;
    pending.push(chunk);
    pendingBytes += byteCount;
    changed = true;
    if (pending.length >= INSERT_PARTS || pendingBytes >= INSERT_BYTES) await flush();
  }
  await flush();
  if (changed) await sql.run("update dataset_captures set record_count = ?, byte_count = ?, chunk_count = ?, next_part_index = ?, open_record_bytes = ?, updated_at_ms = ? where capture_id = ? and scope_key = ?", [head.record_count, head.byte_count, head.chunk_count, head.next_part_index, head.open_record_bytes, Date.now(), head.capture_id, head.scope_key]);
  return { nextSequence: head.chunk_count };
}

function identical(left: AutomationStudioDatasetCaptureChunk, right: AutomationStudioDatasetCaptureChunk): boolean {
  return left.sequence === right.sequence && left.recordIndex === right.recordIndex && left.partIndex === right.partIndex && left.finalPart === right.finalPart && left.bytesBase64 === right.bytesBase64 && left.digest === right.digest;
}
