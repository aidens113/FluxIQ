import { createHash } from "node:crypto";
import type { AutomationStudioSqlExecutor } from "../database.ts";
import type { DatasetCaptureInventoryFence } from "./fence.ts";

type Identity = { position: number; capture_id: string; dataset_id: string; scope_key: string; run_id: string | null; source_key: string; schema_key: string; media_type: string; created_at_ms: number };

/** Stream immutable identity only. Counts/state may evolve without changing membership. */
export async function readDatasetCaptureInventorySnapshot(sql: AutomationStudioSqlExecutor, input: { after?: DatasetCaptureInventoryFence; through?: DatasetCaptureInventoryFence; signal?: AbortSignal }): Promise<DatasetCaptureInventoryFence> {
  const latest = input.through ?? await sql.get<{ position: number; captureId: string }>("select rowid as position, capture_id as captureId from dataset_captures order by rowid desc limit 1");
  const upper = latest?.position ?? 0;
  if (!integer(upper) || input.after && input.after.position > upper) throw new Error("capture.checkpoint_expired");
  const prefix = createHash("sha256");
  const before = createHash("sha256");
  let position = 0;
  let captureId: string | null = null;
  let beforeAnchor: string | null = null;
  while (position < upper) {
    if (input.signal?.aborted) throw new Error("capture.cancelled");
    const rows = await sql.all<Identity>("select rowid as position, capture_id, dataset_id, scope_key, run_id, source_key, schema_key, media_type, created_at_ms from dataset_captures where rowid > ? and rowid <= ? order by rowid limit 128", [position, upper]);
    if (rows.length === 0) break;
    for (const row of rows) {
      if (!integer(row.position) || row.position <= position || row.position > upper) throw new Error("capture.inventory_corrupt");
      const identity = JSON.stringify([row.position, row.capture_id, row.dataset_id, row.scope_key, row.run_id, row.source_key, row.schema_key, row.media_type, row.created_at_ms]) + "\n";
      prefix.update(identity);
      if (input.after && row.position <= input.after.position) {
        before.update(identity);
        if (row.position === input.after.position) beforeAnchor = row.capture_id;
      }
      position = row.position;
      captureId = row.capture_id;
    }
  }
  if (input.signal?.aborted) throw new Error("capture.cancelled");
  const fence: DatasetCaptureInventoryFence = { position, captureId, digest: prefix.digest("hex") };
  if (position !== upper || captureId !== (latest?.captureId ?? null)) throw new Error("capture.checkpoint_expired");
  if (input.after && (beforeAnchor !== input.after.captureId || before.digest("hex") !== input.after.digest)) throw new Error("capture.checkpoint_expired");
  if (input.through && fence.digest !== input.through.digest) throw new Error("capture.inventory_changed");
  return fence;
}

function integer(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
