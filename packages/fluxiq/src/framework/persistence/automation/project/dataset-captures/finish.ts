import { createHash } from "node:crypto";
import type { AutomationStudioDatasetCaptureFinish, AutomationStudioDatasetCaptureReceipt } from "@fluxiq/contracts/records";
import type { AutomationStudioSqlExecutor } from "../database.ts";
import type { DatasetCaptureRow } from "./row.ts";
import type { DatasetCaptureStoredChunk } from "./stored-chunk.ts";
import { datasetCaptureChunkFromRow } from "./chunk-from-row.ts";
import { datasetCaptureReceipt } from "./receipt.ts";
import { datasetCaptureInteger } from "./integer.ts";
import { validatedDatasetCaptureChunk } from "./validated-chunk.ts";

/** Verify stored framing and hash incrementally before publishing the immutable receipt. */
export async function finishDatasetCapture(sql: AutomationStudioSqlExecutor, head: DatasetCaptureRow, input: AutomationStudioDatasetCaptureFinish): Promise<AutomationStudioDatasetCaptureReceipt> {
  if (head.state !== "writing") {
    const receipt = datasetCaptureReceipt(head);
    if (receipt.state === input.state && receipt.recordCount === input.recordCount && receipt.byteCount === input.byteCount && receipt.chunkCount === input.chunkCount && receipt.digest === input.digest && JSON.stringify(receipt.exclusions) === JSON.stringify(input.exclusions) && JSON.stringify(receipt.issues) === JSON.stringify(input.issues)) return receipt;
    throw new Error("capture.immutable");
  }
  const digest = createHash("sha256");
  let sequence = 0, recordCount = 0, partIndex = 0, byteCount = 0, openRecordBytes = 0;
  for (;;) {
    const page = await sql.all<DatasetCaptureStoredChunk>("select * from dataset_capture_chunks where capture_id = ? and sequence >= ? order by sequence limit 128", [head.capture_id, sequence]);
    if (!page.length) break;
    for (const stored of page) {
      const checked = validatedDatasetCaptureChunk(datasetCaptureChunkFromRow(stored));
      const chunk = checked.chunk;
      if (chunk.sequence !== sequence || chunk.recordIndex !== recordCount || chunk.partIndex !== partIndex) throw new Error("capture.framing_corrupt");
      digest.update(checked.bytes);
      byteCount = datasetCaptureInteger(byteCount + checked.byteCount);
      openRecordBytes = datasetCaptureInteger(openRecordBytes + checked.byteCount);
      sequence = datasetCaptureInteger(sequence + 1);
      if (chunk.finalPart) {
        if (openRecordBytes === 0) throw new Error("capture.empty_record");
        recordCount = datasetCaptureInteger(recordCount + 1);
        partIndex = 0;
        openRecordBytes = 0;
      } else partIndex = datasetCaptureInteger(partIndex + 1);
    }
  }
  if (partIndex !== 0 || openRecordBytes !== 0) throw new Error("capture.record_unfinished");
  if (sequence !== head.chunk_count || byteCount !== head.byte_count || recordCount !== head.record_count || head.next_part_index !== 0 || head.open_record_bytes !== 0) throw new Error("capture.counts_corrupt");
  if (input.chunkCount !== sequence || input.byteCount !== byteCount || input.recordCount !== recordCount) throw new Error("capture.count_mismatch");
  const streamDigest = digest.digest("hex");
  if (input.digest !== streamDigest) throw new Error("capture.stream_digest_mismatch");
  head.state = input.state;
  head.digest = streamDigest;
  head.exclusions_json = JSON.stringify(input.exclusions);
  head.issues_json = JSON.stringify(input.issues);
  await sql.run("update dataset_captures set state = ?, digest = ?, exclusions_json = ?, issues_json = ?, updated_at_ms = ? where capture_id = ? and scope_key = ?", [head.state, head.digest, head.exclusions_json, head.issues_json, Date.now(), head.capture_id, head.scope_key]);
  return datasetCaptureReceipt(head);
}
