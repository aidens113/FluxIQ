import { createHash } from "node:crypto";
import type { AutomationStudioDatasetCaptureChunk, AutomationStudioDatasetCaptureReader, AutomationStudioDatasetCaptureReceipt, AutomationStudioDatasetCaptureRef } from "@fluxiq/contracts/records";

const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

export function captureFixture(texts: readonly string[], partBytes = 65536) {
  const ref: AutomationStudioDatasetCaptureRef = { version: 1, captureId: "capture.rows", datasetId: "source.rows" };
  const chunks: AutomationStudioDatasetCaptureChunk[] = [];
  const digest = createHash("sha256");
  let byteCount = 0;
  for (const [recordIndex, text] of texts.entries()) {
    const bytes = Buffer.from(text);
    digest.update(bytes);
    byteCount += bytes.length;
    for (let offset = 0, partIndex = 0; offset < bytes.length; offset += partBytes, partIndex += 1) {
      const part = bytes.subarray(offset, offset + partBytes);
      chunks.push({ captureId: ref.captureId, sequence: chunks.length, recordIndex, partIndex, finalPart: offset + part.length === bytes.length, bytesBase64: part.toString("base64"), digest: hash(part) });
    }
  }
  const receipt: AutomationStudioDatasetCaptureReceipt = { ...ref, state: "complete", recordCount: texts.length, byteCount, chunkCount: chunks.length, digest: digest.digest("hex"), exclusions: { count: 0, reasons: [] }, issues: [] };
  const receipts = new Map([[ref.captureId, receipt]]);
  const reader: AutomationStudioDatasetCaptureReader = {
    getReceipt: async (captureId) => receipts.has(captureId) ? structuredClone(receipts.get(captureId)!) : null,
    chunks: async function* () { for (const chunk of chunks) yield { ...chunk }; }
  };
  return { ref, receipt, receipts, chunks, reader };
}
