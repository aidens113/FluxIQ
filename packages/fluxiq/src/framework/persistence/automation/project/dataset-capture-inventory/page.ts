import type { AutomationStudioSqlExecutor } from "../database.ts";
import type { DatasetCaptureInventoryFence } from "./fence.ts";
import type { DatasetCaptureReadbackHead } from "../dataset-capture-readback/index.ts";
import type { DatasetCaptureInventorySlice } from "./slice.ts";
import { readDatasetCaptureInventorySnapshot } from "./snapshot.ts";

/** Fenced metadata pages; no source bytes or unbounded metadata result array is read. */
export async function readDatasetCaptureInventoryPage(sql: AutomationStudioSqlExecutor, input: { after: DatasetCaptureInventoryFence; through: DatasetCaptureInventoryFence; position: number; encodedBudget: number; runId?: string | null; signal?: AbortSignal }, readHead: (sql: AutomationStudioSqlExecutor, captureId: string) => Promise<DatasetCaptureReadbackHead>): Promise<DatasetCaptureInventorySlice> {
  await readDatasetCaptureInventorySnapshot(sql, input);
  if (!Number.isSafeInteger(input.position) || input.position < input.after.position || input.position > input.through.position || !Number.isSafeInteger(input.encodedBudget) || input.encodedBudget < 0) throw new Error("capture.invalid_cursor");
  const captures: DatasetCaptureInventorySlice["captures"] = [];
  let position = input.position;
  let remaining = input.encodedBudget;
  const filtered = Object.hasOwn(input, "runId");
  while (position < input.through.position) {
    if (input.signal?.aborted) throw new Error("capture.cancelled");
    const rows = await sql.all<{ position: number; capture_id: string }>(`select rowid as position, capture_id from dataset_captures where rowid > ? and rowid <= ?${filtered ? " and run_id is ?" : ""} order by rowid limit 128`, filtered ? [position, input.through.position, input.runId] : [position, input.through.position]);
    if (rows.length === 0) return { captures, nextPosition: input.through.position, exhausted: true };
    for (const row of rows) {
      if (!Number.isSafeInteger(row.position) || row.position <= position || row.position > input.through.position) throw new Error("capture.inventory_corrupt");
      const head = await readHead(sql, row.capture_id);
      const bytes = Buffer.byteLength(JSON.stringify(head.capture), "utf8") + (captures.length ? 1 : 0);
      if (bytes > remaining) {
        if (captures.length === 0) throw new Error("capture.readback_metadata_too_large");
        return { captures, nextPosition: position, exhausted: false };
      }
      captures.push(head.capture);
      remaining -= bytes;
      position = row.position;
    }
  }
  if (input.signal?.aborted) throw new Error("capture.cancelled");
  return { captures, nextPosition: position, exhausted: true };
}
