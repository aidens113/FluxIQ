import type { AutomationStudioDatasetCaptureReadbackFragment } from "@fluxiq/contracts/records";
import type { AutomationStudioSqlExecutor } from "../database.ts";
import type { DatasetCaptureReadbackPosition } from "./position.ts";
import type { DatasetCaptureReadbackSlice } from "./slice.ts";
import type { DatasetCaptureReadbackHead } from "./head-value.ts";

type Part = { sequence: number; record_index: number; part_index: number; final_part: number; digest: string; encoded_length: number; tail: string };

/** Bounded SQL substrings; even a trusted producer's huge single chunk is never materialized here. */
export async function readDatasetCaptureReadbackPage(sql: AutomationStudioSqlExecutor, input: { captureId: string; fingerprint: string; position: DatasetCaptureReadbackPosition; encodedBudget: number; signal?: AbortSignal }, readHead: (sql: AutomationStudioSqlExecutor, captureId: string) => Promise<DatasetCaptureReadbackHead>): Promise<DatasetCaptureReadbackSlice> {
  checkAbort(input.signal);
  if (!integer(input.encodedBudget)) throw new Error("capture.readback_budget_exceeded");
  const head = await readHead(sql, input.captureId);
  if (head.fingerprint !== input.fingerprint) throw new Error("capture.snapshot_changed");
  const count = head.capture.receipt.chunkCount;
  let { sequence, byteOffset } = input.position;
  if (!integer(sequence) || sequence > count || !integer(byteOffset) || byteOffset % 3 !== 0 || sequence === count && byteOffset !== 0) throw new Error("capture.invalid_cursor");
  if (sequence === count && count > 0) throw new Error("capture.invalid_cursor");
  const fragments: AutomationStudioDatasetCaptureReadbackFragment[] = [];
  let remaining = input.encodedBudget;
  let previous: Part | undefined;
  if (sequence > 0 && byteOffset === 0) previous = await part(sql, input.captureId, sequence - 1);
  while (sequence < count) {
    checkAbort(input.signal);
    const stored = await part(sql, input.captureId, sequence);
    if (previous && !follows(previous, stored) || sequence === 0 && (stored.record_index !== 0 || stored.part_index !== 0)) throw new Error("capture.framing_corrupt");
    const chunkByteCount = decodedLength(stored);
    if (byteOffset > chunkByteCount || byteOffset === chunkByteCount && chunkByteCount !== 0) throw new Error("capture.invalid_cursor");
    const fragment: AutomationStudioDatasetCaptureReadbackFragment = { captureId: input.captureId, sequence, recordIndex: stored.record_index, partIndex: stored.part_index, finalPart: stored.final_part === 1, digest: stored.digest, byteOffset, chunkByteCount, bytesBase64: "" };
    const overhead = Buffer.byteLength(JSON.stringify(fragment), "utf8") + (fragments.length ? 1 : 0);
    const available = Math.floor((remaining - overhead) / 4) * 4;
    if (available < 0 || available === 0 && chunkByteCount > 0) {
      if (fragments.length === 0) throw new Error("capture.readback_budget_exceeded");
      break;
    }
    const encodedOffset = byteOffset / 3 * 4;
    const characters = Math.min(64 * 1024, available, stored.encoded_length - encodedOffset);
    const slice = await sql.get<{ bytes: string }>("select substr(bytes_base64, ?, ?) as bytes from dataset_capture_chunks where capture_id = ? and sequence = ?", [encodedOffset + 1, characters, input.captureId, sequence]);
    if (!slice || typeof slice.bytes !== "string" || slice.bytes.length !== characters) throw new Error("capture.chunk_missing");
    const bytes = Buffer.from(slice.bytes, "base64");
    if (bytes.toString("base64") !== slice.bytes || bytes.length === 0 && chunkByteCount !== 0) throw new Error("capture.invalid_encoding");
    fragment.bytesBase64 = slice.bytes;
    fragments.push(fragment);
    remaining -= overhead + characters;
    byteOffset += bytes.length;
    if (byteOffset === chunkByteCount) {
      sequence += 1;
      byteOffset = 0;
      previous = stored;
    } else {
      // A single chunk can span arbitrary pages; continue only while packaging permits it.
      previous = undefined;
    }
  }
  checkAbort(input.signal);
  return { fragments, next: { sequence, byteOffset }, exhausted: sequence === count };
}

async function part(sql: AutomationStudioSqlExecutor, captureId: string, sequence: number): Promise<Part> {
  const row = await sql.get<Part>("select sequence, record_index, part_index, final_part, digest, length(bytes_base64) as encoded_length, substr(bytes_base64, -2) as tail from dataset_capture_chunks where capture_id = ? and sequence = ?", [captureId, sequence]);
  if (!row) throw new Error("capture.chunk_missing");
  if (row.sequence !== sequence || !integer(row.record_index) || !integer(row.part_index) || row.final_part !== 0 && row.final_part !== 1 || typeof row.digest !== "string" || !/^[a-f0-9]{64}$/u.test(row.digest)) throw new Error("capture.framing_corrupt");
  return row;
}

function decodedLength(row: Part): number {
  if (!integer(row.encoded_length) || row.encoded_length % 4 !== 0 || typeof row.tail !== "string") throw new Error("capture.invalid_encoding");
  const length = row.encoded_length / 4 * 3 - (row.tail.endsWith("==") ? 2 : row.tail.endsWith("=") ? 1 : 0);
  if (!integer(length)) throw new Error("capture.invalid_encoding");
  return length;
}

function follows(previous: Part, next: Part): boolean {
  return next.record_index === previous.record_index + previous.final_part && next.part_index === (previous.final_part ? 0 : previous.part_index + 1);
}

function integer(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function checkAbort(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new Error("capture.cancelled");
}
