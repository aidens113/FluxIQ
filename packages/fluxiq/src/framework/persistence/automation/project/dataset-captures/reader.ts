import type { AutomationStudioDatasetCaptureChunk, AutomationStudioDatasetCaptureReader, AutomationStudioDatasetCaptureReceipt } from "@fluxiq/contracts/records";
import type { AutomationStudioProjectDatabaseLease, AutomationStudioProjectDatabasePool } from "../database.ts";
import { datasetCaptureIdentifier } from "./identifier.ts";
import { openDatasetCaptureLease } from "./open-lease.ts";
import { datasetCaptureReceipt } from "./receipt.ts";
import { readDatasetCaptureChunks } from "./read.ts";
import type { DatasetCaptureRow } from "./row.ts";
import { readDatasetCaptureReadbackPage, type DatasetCaptureReadbackHead, type DatasetCaptureReadbackPosition, type DatasetCaptureReadbackSlice } from "../dataset-capture-readback/index.ts";
import { readDatasetCaptureReadbackHead } from "./readback-head.ts";

/**
 * Read-only project capability for an authorized service, including prior runs' originals.
 * The service must check project permission before opening; no source request grants it.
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
    try { return await this.lease.database.transaction(sql => readDatasetCaptureReadbackPage(sql, input, readDatasetCaptureReadbackHead)); }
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
