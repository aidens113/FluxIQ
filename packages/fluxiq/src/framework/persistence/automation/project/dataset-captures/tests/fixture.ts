import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { AutomationStudioDatasetCaptureChunk, AutomationStudioDatasetCaptureFinish } from "@fluxiq/contracts/records";
import { AutomationStudioProjectDatabasePool } from "../../database.ts";
import { AutomationStudioProjectDatasetCaptureStore, type AutomationStudioDatasetCaptureScope } from "../index.ts";

/**
 * `idleCloseMs` is the pool's grace period. A test of a service path passes the service's own
 * (`AUTOMATION_STUDIO_PROJECT_DATABASE_IDLE_CLOSE_MS`), so its storage opens and closes as it does
 * in the service rather than once per operation.
 */
export async function captureFixture(options: { idleCloseMs?: number } = {}) {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), "fluxiq-source-capture-"));
  const pool = new AutomationStudioProjectDatabasePool({ rootDir, ...(options.idleCloseMs === undefined ? {} : { idleCloseMs: options.idleCloseMs }) });
  const stores: AutomationStudioProjectDatasetCaptureStore[] = [];
  const open = async (scope: AutomationStudioDatasetCaptureScope = { sessionId: "session.one" }, projectId = "project.one") => {
    const store = await AutomationStudioProjectDatasetCaptureStore.open({ pool, projectId, scope });
    stores.push(store);
    return store;
  };
  return {
    pool, rootDir, open,
    async close() {
      for (const store of stores) await store.close();
      await pool.closeAll();
      await rm(rootDir, { recursive: true, force: true });
    }
  };
}

export const beginCapture = (store: AutomationStudioProjectDatasetCaptureStore) => store.begin({ datasetId: "data.one", sourceKey: "source.one", schemaKey: "source.json.v1", mediaType: "application/json" });

export function captureChunk(captureId: string, sequence: number, bytes: Buffer, recordIndex = sequence, partIndex = 0, finalPart = true): AutomationStudioDatasetCaptureChunk {
  return { captureId, sequence, recordIndex, partIndex, finalPart, bytesBase64: bytes.toString("base64"), digest: createHash("sha256").update(bytes).digest("hex") };
}

export function finishCapture(captureId: string, bytes: Buffer, recordCount = 1, chunkCount = 1): AutomationStudioDatasetCaptureFinish {
  return { captureId, recordCount, byteCount: bytes.byteLength, chunkCount, digest: createHash("sha256").update(bytes).digest("hex"), state: "complete", exclusions: { count: 0, reasons: [] }, issues: [] };
}

export async function captureBytes(store: AutomationStudioProjectDatasetCaptureStore, captureId: string): Promise<Buffer> {
  const bytes: Buffer[] = [];
  for await (const chunk of store.chunks({ captureId })) bytes.push(Buffer.from(chunk.bytesBase64, "base64"));
  return Buffer.concat(bytes);
}
