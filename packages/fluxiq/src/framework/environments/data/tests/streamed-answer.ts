// What a client that streams its rows answers a read with: its rows written raw
// to the project's captures, and in their place where they are kept.

import { createAutomationStudioDatasetCaptureDigest } from "@fluxiq/contracts/dataset-capture-digest";
import type { EnvironmentDataResult } from "@fluxiq/contracts/environment-nodes";
import type { AutomationStudioDatasetCaptureWriter } from "@fluxiq/contracts/records";
import type { JsonObject, JsonValue } from "../../../../core/index.ts";

const digestOf = (bytes: Buffer): string => {
  const digest = createAutomationStudioDatasetCaptureDigest();
  digest.update(bytes);
  return digest.digestHex();
};

/** The answer's payload for `result`, its rows streamed through `writer`; one record a part. */
export async function streamedAnswer(result: EnvironmentDataResult, writer: AutomationStudioDatasetCaptureWriter): Promise<JsonObject> {
  const { rows, ...rest } = result;
  const recordsCapture = await writer.begin({ datasetId: "tickets", sourceKey: "tickets", schemaKey: "client.rows", mediaType: "application/json" });
  const parts = (rows ?? []).map((row) => Buffer.from(JSON.stringify(row), "utf8"));
  for (const [sequence, bytes] of parts.entries()) {
    await writer.append({ captureId: recordsCapture.captureId, sequence, recordIndex: sequence, partIndex: 0, finalPart: true, bytesBase64: bytes.toString("base64"), digest: digestOf(bytes) });
  }
  const whole = Buffer.concat(parts);
  const receipt = await writer.finish({ captureId: recordsCapture.captureId, recordCount: parts.length, byteCount: whole.length, chunkCount: parts.length, digest: digestOf(whole), state: "complete", exclusions: { count: 0, reasons: [] }, issues: [] });
  return { data: { ...rest, recordsCapture } as unknown as JsonValue, datasetCaptures: [receipt] as unknown as JsonValue };
}
