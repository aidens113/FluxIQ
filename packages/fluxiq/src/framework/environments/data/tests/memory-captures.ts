// A project's dataset captures, in memory: what a test writes a read's rows to
// and reads them back from through Core's own verified reader.

import type { AutomationStudioDatasetCaptureChunk, AutomationStudioDatasetCaptureReader, AutomationStudioDatasetCaptureReceipt, AutomationStudioDatasetCaptureWriter } from "@fluxiq/contracts/records";

export function memoryCaptures(options: { failAtSequence?: number } = {}): { writer: AutomationStudioDatasetCaptureWriter; reader: AutomationStudioDatasetCaptureReader; failed: string[]; chunks: AutomationStudioDatasetCaptureChunk[] } {
  const chunks: AutomationStudioDatasetCaptureChunk[] = [];
  const failed: string[] = [];
  const receipts = new Map<string, AutomationStudioDatasetCaptureReceipt>();
  const names = { datasetId: "" };
  const writer: AutomationStudioDatasetCaptureWriter = {
    async begin(input) {
      names.datasetId = input.datasetId;
      return { version: 1, captureId: "capture.1", datasetId: input.datasetId };
    },
    async append(chunk) {
      if (chunk.sequence === options.failAtSequence) throw new Error("capture.storage_failed");
      chunks.push(chunk);
      return { nextSequence: chunk.sequence + 1 };
    },
    async finish(input) {
      const receipt: AutomationStudioDatasetCaptureReceipt = { version: 1, captureId: input.captureId, datasetId: names.datasetId, state: input.state, recordCount: input.recordCount, byteCount: input.byteCount, chunkCount: input.chunkCount, digest: input.digest, exclusions: input.exclusions, issues: input.issues };
      receipts.set(input.captureId, receipt);
      return receipt;
    },
    async fail(input) {
      failed.push(input.issue);
      return { version: 1, captureId: input.captureId, datasetId: names.datasetId, state: "failed", recordCount: 0, byteCount: 0, chunkCount: 0, exclusions: { count: 0, reasons: [] }, issues: [input.issue] };
    }
  };
  const reader: AutomationStudioDatasetCaptureReader = {
    async getReceipt(captureId) {
      return receipts.get(captureId) ?? null;
    },
    async *chunks() {
      yield* chunks;
    }
  };
  return { writer, reader, failed, chunks };
}
