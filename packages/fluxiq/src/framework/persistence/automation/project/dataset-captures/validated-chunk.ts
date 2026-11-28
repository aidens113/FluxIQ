import { createHash } from "node:crypto";
import type { AutomationStudioDatasetCaptureChunk } from "@fluxiq/contracts/records";
import { datasetCaptureIdentifier } from "./identifier.ts";
import { datasetCaptureInteger } from "./integer.ts";

/** Validates one part without decoding or parsing its enclosing logical record. */
export function validatedDatasetCaptureChunk(chunk: AutomationStudioDatasetCaptureChunk): { chunk: AutomationStudioDatasetCaptureChunk; byteCount: number; bytes: Buffer } {
  datasetCaptureIdentifier(chunk?.captureId);
  const sequence = datasetCaptureInteger(chunk.sequence);
  const recordIndex = datasetCaptureInteger(chunk.recordIndex);
  const partIndex = datasetCaptureInteger(chunk.partIndex);
  if (typeof chunk.finalPart !== "boolean") throw new TypeError("capture.invalid_framing");
  if (typeof chunk.bytesBase64 !== "string" || typeof chunk.digest !== "string" || !/^[a-f0-9]{64}$/u.test(chunk.digest)) throw new TypeError("capture.invalid_encoding");
  const bytes = Buffer.from(chunk.bytesBase64, "base64");
  if (bytes.toString("base64") !== chunk.bytesBase64) throw new TypeError("capture.invalid_encoding");
  if (createHash("sha256").update(bytes).digest("hex") !== chunk.digest) throw new TypeError("capture.chunk_digest_mismatch");
  return { chunk: { captureId: chunk.captureId, sequence, recordIndex, partIndex, finalPart: chunk.finalPart, bytesBase64: chunk.bytesBase64, digest: chunk.digest }, byteCount: bytes.byteLength, bytes };
}
