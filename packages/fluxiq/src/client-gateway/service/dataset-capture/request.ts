import { CLIENT_GATEWAY_DATASET_CAPTURE_CHUNK_BYTES, type ClientGatewayDatasetCaptureRequest } from "@fluxiq/contracts/client-gateway";

const ID = /^[A-Za-z0-9._:-]{1,200}$/u;
const DIGEST = /^[a-f0-9]{64}$/u;
const CODE = /^[a-z][a-z0-9_.-]{0,199}$/u;
const integer = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const record = (value: unknown): Record<string, unknown> | undefined => typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const keys = (value: Record<string, unknown>, names: string[]) => Object.keys(value).length === names.length && names.every((name) => Object.hasOwn(value, name));
const codes = (value: unknown) => Array.isArray(value) && value.every((item) => typeof item === "string" && CODE.test(item));

/** Validate bounded wire parts before opening storage. No source values appear in diagnostics. */
export function readClientGatewayDatasetCaptureRequest(value: unknown): ClientGatewayDatasetCaptureRequest | undefined {
  const request = record(value);
  if (!request || !keys(request, ["requestId", "commandId", "operation", "input"]) || typeof request.requestId !== "string" || !ID.test(request.requestId) || typeof request.commandId !== "string" || !ID.test(request.commandId)) return undefined;
  const input = record(request.input);
  if (!input) return undefined;
  if (request.operation === "begin") {
    if (!keys(input, ["datasetId", "sourceKey", "schemaKey", "mediaType"]) || input.mediaType !== "application/json" || ![input.datasetId, input.sourceKey, input.schemaKey].every((id) => typeof id === "string" && ID.test(id))) return undefined;
  } else {
    if (typeof input.captureId !== "string" || !ID.test(input.captureId)) return undefined;
    if (request.operation === "append") {
      if (!keys(input, ["captureId", "sequence", "recordIndex", "partIndex", "finalPart", "bytesBase64", "digest"]) || ![input.sequence, input.recordIndex, input.partIndex].every(integer) || typeof input.finalPart !== "boolean" || typeof input.bytesBase64 !== "string" || typeof input.digest !== "string" || !DIGEST.test(input.digest)) return undefined;
      const bytes = input.bytesBase64;
      if (bytes.length > Math.ceil(CLIENT_GATEWAY_DATASET_CAPTURE_CHUNK_BYTES / 3) * 4 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(bytes)) return undefined;
      const decoded = Buffer.from(bytes, "base64");
      if (decoded.length === 0 || decoded.length > CLIENT_GATEWAY_DATASET_CAPTURE_CHUNK_BYTES || decoded.toString("base64") !== bytes) return undefined;
    } else if (request.operation === "finish") {
      const exclusions = record(input.exclusions);
      if (!keys(input, ["captureId", "recordCount", "byteCount", "chunkCount", "digest", "state", "exclusions", "issues"]) || ![input.recordCount, input.byteCount, input.chunkCount].every(integer) || typeof input.digest !== "string" || !DIGEST.test(input.digest) || (input.state !== "complete" && input.state !== "incomplete") || !exclusions || !keys(exclusions, ["count", "reasons"]) || !integer(exclusions.count) || !codes(exclusions.reasons) || !codes(input.issues)) return undefined;
    } else if (request.operation === "fail") {
      if (!keys(input, ["captureId", "issue"]) || typeof input.issue !== "string" || !CODE.test(input.issue)) return undefined;
    } else return undefined;
  }
  return request as ClientGatewayDatasetCaptureRequest;
}
