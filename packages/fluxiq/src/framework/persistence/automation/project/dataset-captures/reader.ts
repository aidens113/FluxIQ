import type { AutomationStudioDatasetCaptureChunk, AutomationStudioDatasetCaptureReader, AutomationStudioDatasetCaptureReceipt } from "@fluxiq/contracts/records";
import type { AutomationStudioProjectDatabaseLease, AutomationStudioProjectDatabasePool } from "../database.ts";
import { datasetCaptureIdentifier } from "./identifier.ts";
import { openDatasetCaptureLease } from "./open-lease.ts";
import { datasetCaptureReceipt } from "./receipt.ts";
import { readDatasetCaptureChunks } from "./read.ts";
import type { DatasetCaptureRow } from "./row.ts";
import { readDatasetCaptureReadbackPage, type DatasetCaptureReadbackHead, type DatasetCaptureReadbackPosition, type DatasetCaptureReadbackSlice } from "../dataset-capture-readback/index.ts";
import { readDatasetCaptureInventorySnapshot, readDatasetCaptureInventoryPage, type DatasetCaptureInventoryFence, type DatasetCaptureInventorySlice } from "../dataset-capture-inventory/index.ts";
import { readDatasetCaptureReadbackHead } from "./readback-head.ts";

/**
 * Read-only project capability for an authorized service, including prior runs' originals.
 * The service must check project permission before opening; no source request grants it.
 * Every read is a snapshot (`readTransaction`) and takes no write lock, so a review never blocks
 * a capture being written on another connection, nor waits on one.
 */
export class AutomationStudioProjectDatasetCaptureReader implements AutomationStudioDatasetCaptureReader {
  private constructor(private readonly lease: AutomationStudioProjectDatabaseLease) {}

  static async open(input: { pool: AutomationStudioProjectDatabasePool | undefined; projectId: string }): Promise<AutomationStudioProjectDatasetCaptureReader> {
    return new AutomationStudioProjectDatasetCaptureReader(await openDatasetCaptureLease(input));
  }

  close(): Promise<void> { return this.lease.release(); }

  async readbackHead(captureId: string): Promise<DatasetCaptureReadbackHead> {
    try { return await readDatasetCaptureReadbackHead(this.lease.database, captureId); }
    catch (error) { throw readbackError(error); }
  }

  async readbackPage(input: { captureId: string; fingerprint: string; position: DatasetCaptureReadbackPosition; encodedBudget: number; signal?: AbortSignal }): Promise<DatasetCaptureReadbackSlice> {
    try { return await this.lease.database.readTransaction(sql => readDatasetCaptureReadbackPage(sql, input, readDatasetCaptureReadbackHead)); }
    catch (error) { throw readbackError(error); }
  }

  async inventorySnapshot(input: { after?: DatasetCaptureInventoryFence; signal?: AbortSignal }): Promise<DatasetCaptureInventoryFence> {
    try { return await this.lease.database.readTransaction(sql => readDatasetCaptureInventorySnapshot(sql, input)); }
    catch (error) { throw readbackError(error); }
  }

  async inventoryPage(input: { after: DatasetCaptureInventoryFence; through: DatasetCaptureInventoryFence; position: number; encodedBudget: number; runId?: string | null; signal?: AbortSignal }): Promise<DatasetCaptureInventorySlice> {
    try { return await this.lease.database.readTransaction(sql => readDatasetCaptureInventoryPage(sql, input, readDatasetCaptureReadbackHead)); }
    catch (error) { throw readbackError(error); }
  }

  async getReceipt(captureId: string): Promise<AutomationStudioDatasetCaptureReceipt | null> {
    datasetCaptureIdentifier(captureId);
    try {
      const head = await this.lease.database.get<DatasetCaptureRow>("select * from dataset_captures where capture_id = ?", [captureId]);
      return head ? datasetCaptureReceipt(head) : null;
    } catch { throw new Error("capture.storage_failed"); }
  }

  async *chunks(input: { captureId: string; afterSequence?: number }): AsyncGenerator<AutomationStudioDatasetCaptureChunk> {
    const captureId = datasetCaptureIdentifier(input?.captureId);
    try {
      const head = await this.lease.database.get<DatasetCaptureRow>("select * from dataset_captures where capture_id = ?", [captureId]);
      if (!head) throw new Error("capture.not_found");
      yield* readDatasetCaptureChunks(this.lease.database, head, input.afterSequence ?? -1);
    } catch (error) {
      if (error instanceof Error && /^capture\.[a-z_]+$/u.test(error.message)) throw error;
      throw new Error("capture.storage_failed");
    }
  }
}

function readbackError(error: unknown): Error {
  return error instanceof Error && /^capture\.[a-z_]+$/u.test(error.message) ? error : new Error("capture.storage_failed");
}
