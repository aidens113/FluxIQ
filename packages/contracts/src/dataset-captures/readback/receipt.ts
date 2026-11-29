import type { AutomationStudioDatasetCaptureReceipt } from "../receipt.ts";
import { captureReadbackDataArray } from "./data-array.ts";
import { captureReadbackDataRecord } from "./data-record.ts";

/** Strict, descriptor-safe canonical receipt copy used before equality or projection. */
export function captureReadbackReceipt(value: unknown): AutomationStudioDatasetCaptureReceipt | undefined {
  const fields = captureReadbackDataRecord(value, ["version", "captureId", "datasetId", "state", "recordCount", "byteCount", "chunkCount", "exclusions", "issues"], ["digest"]);
  if (!fields || fields.version !== 1 || !identifier(fields.captureId) || !identifier(fields.datasetId)) return undefined;
  if (fields.state !== "complete" && fields.state !== "incomplete" && fields.state !== "failed" && fields.state !== "legacy_unknown") return undefined;
  if (!integer(fields.recordCount) || !integer(fields.byteCount) || !integer(fields.chunkCount) || fields.recordCount > fields.chunkCount) return undefined;
  if (fields.chunkCount === 0 && (fields.byteCount !== 0 || fields.recordCount !== 0)) return undefined;
  if (Object.hasOwn(fields, "digest") && (typeof fields.digest !== "string" || !/^[a-f0-9]{64}$/u.test(fields.digest))) return undefined;
  if (fields.state === "complete" && fields.digest === undefined) return undefined;
  const exclusions = captureReadbackDataRecord(fields.exclusions, ["count", "reasons"]);
  const issues = codes(fields.issues);
  const reasons = codes(exclusions?.reasons);
  if (!exclusions || !integer(exclusions.count) || !issues || !reasons || (exclusions.count === 0) !== (reasons.length === 0)) return undefined;
  if (fields.state === "complete" && issues.length !== 0) return undefined;
  const result: AutomationStudioDatasetCaptureReceipt = { version: 1, captureId: fields.captureId, datasetId: fields.datasetId, state: fields.state, recordCount: fields.recordCount, byteCount: fields.byteCount, chunkCount: fields.chunkCount, exclusions: { count: exclusions.count, reasons }, issues };
  if (typeof fields.digest === "string") result.digest = fields.digest;
  return result;
}

function identifier(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9._:-]{1,200}$/u.test(value) && value !== "." && value !== "..";
}

function integer(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function codes(value: unknown): string[] | undefined {
  const items = captureReadbackDataArray(value);
  return items?.every(item => typeof item === "string" && item.length <= 200 && /^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+$/u.test(item)) ? items as string[] : undefined;
}
