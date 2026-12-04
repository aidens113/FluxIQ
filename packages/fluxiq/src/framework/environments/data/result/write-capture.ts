import { jsonText } from "@fluxiq/contracts/core";
import { createAutomationStudioDatasetCaptureDigest } from "@fluxiq/contracts/dataset-capture-digest";
import type { AutomationStudioDatasetCaptureReceipt, AutomationStudioDatasetCaptureRef, AutomationStudioDatasetCaptureWriter } from "@fluxiq/contracts/records";
import type { AutomationStudioDatasetCaptureDataValue } from "../../../../engine/automation/records/source/index.ts";
import type { EnvironmentReadData } from "../read/index.ts";

/** How much of one record a part holds. It sizes the parts and bounds nothing: a record has as many as it needs. */
const PART_BYTES = 65_536;

/**
 * Writes a read's rows, whole, as a dataset capture of the project, and answers
 * it as the trusted value the result path reads. For rows a client answered
 * with; rows it streamed are a capture already. A capture that cannot be
 * finished is marked failed and the error is thrown, so a read is never reported
 * as captured when it was not.
 */
export async function writeEnvironmentDataCapture(writer: AutomationStudioDatasetCaptureWriter, data: EnvironmentReadData, names: { datasetId: string; sourceKey: string; schemaKey: string }): Promise<AutomationStudioDatasetCaptureDataValue> {
  const ref: AutomationStudioDatasetCaptureRef = await writer.begin({ ...names, mediaType: "application/json" });
  let receipt: AutomationStudioDatasetCaptureReceipt;
  try {
    const whole = createAutomationStudioDatasetCaptureDigest();
    let sequence = 0;
    let byteCount = 0;
    for (const [recordIndex, row] of data.rows.entries()) {
      const record = Buffer.from(jsonText(row), "utf8");
      for (let partIndex = 0, at = 0; at < record.length; partIndex += 1, at += PART_BYTES) {
        const bytes = record.subarray(at, at + PART_BYTES);
        const digest = createAutomationStudioDatasetCaptureDigest();
        digest.update(bytes);
        whole.update(bytes);
        byteCount += bytes.length;
        await writer.append({ captureId: ref.captureId, sequence, recordIndex, partIndex, finalPart: at + PART_BYTES >= record.length, bytesBase64: bytes.toString("base64"), digest: digest.digestHex() });
        sequence += 1;
      }
    }
    const incomplete = data.coverage?.complete === false;
    receipt = await writer.finish({
      captureId: ref.captureId,
      recordCount: data.rows.length,
      byteCount,
      chunkCount: sequence,
      digest: whole.digestHex(),
      state: incomplete ? "incomplete" : "complete",
      exclusions: { count: 0, reasons: [] },
      issues: incomplete ? [data.coverage?.reason ?? "environment.read_incomplete"] : []
    });
  } catch (error) {
    try {
      await writer.fail({ captureId: ref.captureId, issue: "environment.capture_interrupted" });
    } catch (unmarked) {
      throw new AggregateError([error, unmarked], "The capture could not be written, nor marked failed.");
    }
    throw error;
  }
  return { records: [...data.rows], recordsCapture: ref, datasetCaptures: [receipt], sourceState: receipt.state === "complete" ? "complete" : "incomplete" };
}
