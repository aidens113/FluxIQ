import type { AutomationStudioDatasetCaptureReadbackFragment } from "@fluxiq/contracts/records";
import type { AutomationStudioSqlExecutor } from "../database.ts";
import type { DatasetCaptureReadbackPosition } from "./position.ts";
import type { DatasetCaptureReadbackSlice } from "./slice.ts";
import type { DatasetCaptureReadbackHead } from "./head-value.ts";

type Part = { sequence: number; record_index: number; part_index: number; final_part: number; digest: string; encoded_length: number; tail: string };
type Planned = { fragment: AutomationStudioDatasetCaptureReadbackFragment; encodedOffset: number; characters: number; decoded: number };

// SQL packaging only: how many chunks' framing one statement returns. It never bounds a page,
// a capture or a record; the encoded budget alone decides where a page ends.
const FRAMING_ROWS = 128;

/**
 * Bounded SQL substrings; even a trusted producer's huge single chunk is never materialized here.
 * A page costs a fixed number of statements, not two per chunk: framing is read in windows and the
 * page's bytes in one statement whose substrings together never exceed the encoded budget.
 */
export async function readDatasetCaptureReadbackPage(sql: AutomationStudioSqlExecutor, input: { captureId: string; fingerprint: string; position: DatasetCaptureReadbackPosition; encodedBudget: number; signal?: AbortSignal }, readHead: (sql: AutomationStudioSqlExecutor, captureId: string) => Promise<DatasetCaptureReadbackHead>): Promise<DatasetCaptureReadbackSlice> {
  checkAbort(input.signal);
  if (!integer(input.encodedBudget)) throw new Error("capture.readback_budget_exceeded");
  const head = await readHead(sql, input.captureId);
  if (head.fingerprint !== input.fingerprint) throw new Error("capture.snapshot_changed");
  const count = head.capture.receipt.chunkCount;
  let { sequence, byteOffset } = input.position;
  if (!integer(sequence) || sequence > count || !integer(byteOffset) || byteOffset % 3 !== 0 || sequence === count && byteOffset !== 0) throw new Error("capture.invalid_cursor");
  if (sequence === count && count > 0) throw new Error("capture.invalid_cursor");
  const framing = new FramingWindow(sql, input.captureId, count);
  const planned: Planned[] = [];
  let remaining = input.encodedBudget;
  let previous: Part | undefined;
  if (sequence > 0 && byteOffset === 0) previous = await framing.part(sequence - 1);
  while (sequence < count) {
    checkAbort(input.signal);
    const stored = await framing.part(sequence);
    if (previous && !follows(previous, stored) || sequence === 0 && (stored.record_index !== 0 || stored.part_index !== 0)) throw new Error("capture.framing_corrupt");
    const chunkByteCount = decodedLength(stored);
    if (byteOffset > chunkByteCount || byteOffset === chunkByteCount && chunkByteCount !== 0) throw new Error("capture.invalid_cursor");
    const fragment: AutomationStudioDatasetCaptureReadbackFragment = { captureId: input.captureId, sequence, recordIndex: stored.record_index, partIndex: stored.part_index, finalPart: stored.final_part === 1, digest: stored.digest, byteOffset, chunkByteCount, bytesBase64: "" };
    const overhead = Buffer.byteLength(JSON.stringify(fragment), "utf8") + (planned.length ? 1 : 0);
    const available = Math.floor((remaining - overhead) / 4) * 4;
    if (available < 0 || available === 0 && chunkByteCount > 0) {
      if (planned.length === 0) throw new Error("capture.readback_budget_exceeded");
      break;
    }
    const encodedOffset = byteOffset / 3 * 4;
    const characters = Math.min(64 * 1024, available, stored.encoded_length - encodedOffset);
    // Whole groups of four decode to three bytes; only a chunk's final group can carry padding.
    const decoded = encodedOffset + characters === stored.encoded_length ? chunkByteCount - byteOffset : characters / 4 * 3;
    planned.push({ fragment, encodedOffset, characters, decoded });
    remaining -= overhead + characters;
    byteOffset += decoded;
    if (byteOffset === chunkByteCount) {
      sequence += 1;
      byteOffset = 0;
      previous = stored;
    } else {
      // A single chunk can span arbitrary pages; continue only while packaging permits it.
      previous = undefined;
    }
  }
  const fragments = await fill(sql, input.captureId, planned);
  checkAbort(input.signal);
  return { fragments, next: { sequence, byteOffset }, exhausted: sequence === count };
}

/** Reads the planned fragments' bytes in one statement; each row's substring is exactly its planned span. */
async function fill(sql: AutomationStudioSqlExecutor, captureId: string, planned: Planned[]): Promise<AutomationStudioDatasetCaptureReadbackFragment[]> {
  if (!planned.length) return [];
  const first = planned[0]!;
  const last = planned.at(-1)!;
  const firstSequence = first.fragment.sequence;
  const lastSequence = last.fragment.sequence;
  const start = first.encodedOffset + 1;
  const lastStart = lastSequence === firstSequence ? first.encodedOffset : 0;
  const lastLength = last.encodedOffset + last.characters - lastStart;
  const rows = await sql.all<{ sequence: number; bytes: string }>(
    "select sequence, substr(bytes_base64, case when sequence = ? then ? else 1 end, case when sequence = ? then ? else length(bytes_base64) end) as bytes from dataset_capture_chunks where capture_id = ? and sequence >= ? and sequence <= ? order by sequence",
    [firstSequence, start, lastSequence, lastLength, captureId, firstSequence, lastSequence]
  );
  if (rows.length !== lastSequence - firstSequence + 1) throw new Error("capture.chunk_missing");
  const fragments: AutomationStudioDatasetCaptureReadbackFragment[] = [];
  let row = 0;
  let rowStart = first.encodedOffset;
  for (const item of planned) {
    while (rows[row]!.sequence !== item.fragment.sequence) {
      row += 1;
      rowStart = 0;
      if (row >= rows.length || rows[row]!.sequence > item.fragment.sequence) throw new Error("capture.chunk_missing");
    }
    const value = rows[row]!.bytes;
    if (typeof value !== "string") throw new Error("capture.chunk_missing");
    const text = value.slice(item.encodedOffset - rowStart, item.encodedOffset - rowStart + item.characters);
    if (text.length !== item.characters) throw new Error("capture.chunk_missing");
    const bytes = Buffer.from(text, "base64");
    if (bytes.toString("base64") !== text || bytes.length === 0 && item.fragment.chunkByteCount !== 0 || bytes.length !== item.decoded) throw new Error("capture.invalid_encoding");
    fragments.push({ ...item.fragment, bytesBase64: text });
  }
  return fragments;
}

/** Ordered framing reads, a window of rows per statement, with each row checked as it is used. */
class FramingWindow {
  private rows: Part[] = [];
  private index = 0;

  constructor(private readonly sql: AutomationStudioSqlExecutor, private readonly captureId: string, private readonly count: number) {}

  async part(sequence: number): Promise<Part> {
    let row = this.rows[this.index];
    if (!row || row.sequence !== sequence) {
      const next = this.rows[this.index + 1];
      if (next && next.sequence === sequence) row = this.rows[this.index += 1];
      else {
        this.rows = await this.sql.all<Part>("select sequence, record_index, part_index, final_part, digest, length(bytes_base64) as encoded_length, substr(bytes_base64, -2) as tail from dataset_capture_chunks where capture_id = ? and sequence >= ? and sequence < ? order by sequence limit ?", [this.captureId, sequence, this.count, FRAMING_ROWS]);
        this.index = 0;
        row = this.rows[0];
      }
    }
    if (!row || row.sequence !== sequence) throw new Error("capture.chunk_missing");
    if (!integer(row.record_index) || !integer(row.part_index) || row.final_part !== 0 && row.final_part !== 1 || typeof row.digest !== "string" || !/^[a-f0-9]{64}$/u.test(row.digest)) throw new Error("capture.framing_corrupt");
    return row;
  }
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
