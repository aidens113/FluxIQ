import { createAutomationStudioDatasetCaptureDigest } from "@fluxiq/contracts/dataset-capture-digest";
import { copyAutomationStudioRecordJson, serializeAutomationStudioRecordJson, type AutomationStudioDatasetCaptureReader, type AutomationStudioDatasetCaptureReceipt, type AutomationStudioDatasetCaptureRef } from "@fluxiq/contracts/records";
import type { JsonObject } from "../../../../core/index.ts";
import type { AutomationStudioDatasetCaptureDataValue } from "./data-value.ts";
import { AutomationStudioDatasetCaptureReadError } from "./read-error.ts";
import { freezeAutomationStudioDatasetCaptureData } from "./freeze.ts";

/** Read one command's complete logical row stream through an authorized project capability. */
export async function readAutomationStudioDatasetCaptureRecords(input: {
  reader: AutomationStudioDatasetCaptureReader;
  recordsCapture: AutomationStudioDatasetCaptureRef;
  datasetCaptures: readonly AutomationStudioDatasetCaptureReceipt[];
  signal?: AbortSignal | undefined;
}): Promise<AutomationStudioDatasetCaptureDataValue> {
  const receipts: AutomationStudioDatasetCaptureReceipt[] = [];
  const fail = (code: string): never => { throw new AutomationStudioDatasetCaptureReadError(code, receipts); };
  const active = () => { if (input.signal?.aborted) fail("capture.cancelled"); };
  active();
  if (!Array.isArray(input.datasetCaptures) || !input.datasetCaptures.length) fail("capture.receipt_missing");
  const ids = new Set<string>();
  for (const claimed of input.datasetCaptures) {
    active();
    if (!claimed || typeof claimed.captureId !== "string" || ids.has(claimed.captureId)) fail("capture.receipt_invalid");
    ids.add(claimed.captureId);
    let actual: AutomationStudioDatasetCaptureReceipt | null;
    try { actual = await input.reader.getReceipt(claimed.captureId); }
    catch { return fail("capture.storage_failed"); }
    if (!actual || serializeAutomationStudioRecordJson(actual, true) !== serializeAutomationStudioRecordJson(claimed, true)) return fail("capture.receipt_invalid");
    receipts.push(actual);
  }
  if (receipts.some((receipt) => receipt.state === "failed" || receipt.state === "legacy_unknown" || !receipt.digest)) fail("capture.source_unavailable");
  const ref = input.recordsCapture;
  if (!ref || ref.version !== 1 || Object.keys(ref).some((key) => !["version", "captureId", "datasetId"].includes(key))) fail("capture.records_ref_invalid");
  const receipt = receipts.find((entry) => entry.captureId === ref.captureId && entry.datasetId === ref.datasetId);
  if (!receipt) return fail("capture.records_ref_invalid");
  const records: JsonObject[] = [];
  const digest = createAutomationStudioDatasetCaptureDigest();
  let sequence = 0, recordIndex = 0, partIndex = 0, byteCount = 0;
  let parts: string[] = [];
  let decoder = new TextDecoder("utf-8", { fatal: true });
  try {
    for await (const chunk of input.reader.chunks({ captureId: receipt.captureId })) {
      active();
      if (chunk.captureId !== receipt.captureId || chunk.sequence !== sequence || chunk.recordIndex !== recordIndex || chunk.partIndex !== partIndex || typeof chunk.finalPart !== "boolean") fail("capture.framing_invalid");
      const bytes = Buffer.from(chunk.bytesBase64, "base64");
      if (!bytes.length || bytes.toString("base64") !== chunk.bytesBase64) fail("capture.encoding_invalid");
      const partDigest = createAutomationStudioDatasetCaptureDigest();
      partDigest.update(bytes);
      if (partDigest.digestHex() !== chunk.digest) fail("capture.digest_invalid");
      digest.update(bytes);
      byteCount += bytes.length;
      sequence += 1;
      parts.push(decoder.decode(bytes, { stream: true }));
      partIndex += 1;
      if (chunk.finalPart) {
        parts.push(decoder.decode());
        let record: unknown;
        try { record = JSON.parse(parts.join("")); }
        catch { return fail("capture.record_invalid"); }
        if (!record || typeof record !== "object" || Array.isArray(record)) fail("capture.record_invalid");
        const checked = copyAutomationStudioRecordJson(record);
        if (!checked || typeof checked !== "object" || Array.isArray(checked)) fail("capture.record_invalid");
        records.push(checked as JsonObject);
        recordIndex += 1;
        partIndex = 0;
        parts = [];
        decoder = new TextDecoder("utf-8", { fatal: true });
      }
    }
  } catch (error) {
    if (error instanceof AutomationStudioDatasetCaptureReadError) throw error;
    return fail("capture.read_failed");
  }
  active();
  if (partIndex || sequence !== receipt.chunkCount || recordIndex !== receipt.recordCount || byteCount !== receipt.byteCount || digest.digestHex() !== receipt.digest) fail("capture.integrity_invalid");
  return freezeAutomationStudioDatasetCaptureData({ records, recordsCapture: { version: 1, captureId: receipt.captureId, datasetId: receipt.datasetId }, datasetCaptures: receipts, sourceState: receipts.some((entry) => entry.state !== "complete") ? "incomplete" : "complete" });
}
