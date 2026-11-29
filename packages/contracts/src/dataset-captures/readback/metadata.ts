import type { AutomationStudioDatasetCaptureReadbackCapture } from "./capture.ts";
import { captureReadbackDataRecord } from "./data-record.ts";
import { captureReadbackReceipt } from "./receipt.ts";

/** One descriptor-safe metadata parser shared by inventory and byte pages. */
export function captureReadbackMetadata(value: unknown): AutomationStudioDatasetCaptureReadbackCapture | undefined {
  const capture = captureReadbackDataRecord(value, ["receipt", "owner", "source"]);
  const receipt = captureReadbackReceipt(capture?.receipt);
  const owner = captureReadbackDataRecord(capture?.owner, ["runId"], ["nodeId", "attemptId"]);
  const source = captureReadbackDataRecord(capture?.source, ["sourceKey", "schemaKey", "mediaType", "createdAt", "updatedAt"]);
  if (!receipt || !owner || !source || owner.runId !== null && !identifier(owner.runId)) return undefined;
  for (const key of ["nodeId", "attemptId"]) if (Object.hasOwn(owner, key) && !identifier(owner[key])) return undefined;
  if (!identifier(source.sourceKey) || !identifier(source.schemaKey) || source.mediaType !== "application/json" || !integer(source.createdAt) || !integer(source.updatedAt)) return undefined;
  const result: AutomationStudioDatasetCaptureReadbackCapture = { receipt, owner: { runId: owner.runId as string | null }, source: { sourceKey: source.sourceKey, schemaKey: source.schemaKey, mediaType: "application/json", createdAt: source.createdAt, updatedAt: source.updatedAt } };
  if (typeof owner.nodeId === "string") result.owner.nodeId = owner.nodeId;
  if (typeof owner.attemptId === "string") result.owner.attemptId = owner.attemptId;
  return result;
}

function identifier(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9._:-]{1,200}$/u.test(value) && value !== "." && value !== "..";
}

function integer(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
