import type { AutomationStudioDatasetCaptureReadbackPage } from "./page.ts";
import type { AutomationStudioDatasetCaptureReadbackFragment } from "./fragment.ts";
import { captureReadbackDataRecord } from "./data-record.ts";
import { captureReadbackDataArray } from "./data-array.ts";
import { captureReadbackBase64Length } from "./base64-length.ts";
import { captureReadbackReceipt } from "./receipt.ts";

/** Validates known boundary fields without evaluating arbitrary getters or source JSON. */
export function parseAutomationStudioDatasetCaptureReadbackPage(value: unknown): { ok: true; page: AutomationStudioDatasetCaptureReadbackPage } | { ok: false; issues: ["capture.invalid_readback_page"] } {
  try {
    const page = parse(value);
    if (page) return { ok: true, page };
  } catch {
    // Hostile descriptors/proxies are invalid input; their exception text is never evidence.
    return { ok: false, issues: ["capture.invalid_readback_page"] };
  }
  return { ok: false, issues: ["capture.invalid_readback_page"] };
}

function parse(value: unknown): AutomationStudioDatasetCaptureReadbackPage | undefined {
  const root = captureReadbackDataRecord(value, ["capture", "fragments", "page"]);
  const capture = captureReadbackDataRecord(root?.capture, ["receipt", "owner", "source"]);
  const receipt = captureReadbackReceipt(capture?.receipt);
  const owner = captureReadbackDataRecord(capture?.owner, ["runId"], ["nodeId", "attemptId"]);
  const source = captureReadbackDataRecord(capture?.source, ["sourceKey", "schemaKey", "mediaType", "createdAt", "updatedAt"]);
  const paging = captureReadbackDataRecord(root?.page, ["nextCursor", "exhausted"]);
  const items = captureReadbackDataArray(root?.fragments);
  if (!receipt || !owner || !source || !paging || !items) return undefined;
  if (owner.runId !== null && !identifier(owner.runId)) return undefined;
  for (const key of ["nodeId", "attemptId"]) if (Object.hasOwn(owner, key) && !identifier(owner[key])) return undefined;
  if (!identifier(source.sourceKey) || !identifier(source.schemaKey) || source.mediaType !== "application/json" || !integer(source.createdAt) || !integer(source.updatedAt)) return undefined;
  if (typeof paging.exhausted !== "boolean" || (paging.nextCursor !== null && (typeof paging.nextCursor !== "string" || paging.nextCursor.length === 0 || paging.nextCursor.length > 4096)) || paging.exhausted !== (paging.nextCursor === null)) return undefined;
  const fragments: AutomationStudioDatasetCaptureReadbackFragment[] = [];
  for (const item of items) {
    const fragment = captureReadbackDataRecord(item, ["captureId", "sequence", "recordIndex", "partIndex", "finalPart", "digest", "byteOffset", "chunkByteCount", "bytesBase64"]);
    if (!fragment || fragment.captureId !== receipt.captureId || !integer(fragment.sequence) || fragment.sequence >= receipt.chunkCount || !integer(fragment.recordIndex) || !integer(fragment.partIndex) || !integer(fragment.byteOffset) || !integer(fragment.chunkByteCount) || typeof fragment.finalPart !== "boolean" || typeof fragment.digest !== "string" || !/^[a-f0-9]{64}$/u.test(fragment.digest)) return undefined;
    const length = captureReadbackBase64Length(fragment.bytesBase64);
    if (length === undefined || fragment.byteOffset % 3 !== 0 || fragment.byteOffset + length > fragment.chunkByteCount || fragment.chunkByteCount > receipt.byteCount || fragment.recordIndex > receipt.recordCount || fragment.finalPart && fragment.recordIndex >= receipt.recordCount || (fragment.chunkByteCount > 0 && length === 0)) return undefined;
    if (fragment.sequence === 0 && (fragment.recordIndex !== 0 || fragment.partIndex !== 0)) return undefined;
    const checked = fragment as unknown as AutomationStudioDatasetCaptureReadbackFragment;
    const previous = fragments.at(-1);
    if (previous && !continues(previous, checked)) return undefined;
    fragments.push(checked);
  }
  const last = fragments.at(-1);
  if (!last && (!paging.exhausted || receipt.chunkCount !== 0)) return undefined;
  if (last && paging.exhausted && (last.sequence !== receipt.chunkCount - 1 || last.byteOffset + captureReadbackBase64Length(last.bytesBase64)! !== last.chunkByteCount || last.recordIndex + (last.finalPart ? 1 : 0) !== receipt.recordCount)) return undefined;
  if (last && !paging.exhausted && last.sequence === receipt.chunkCount - 1 && last.byteOffset + captureReadbackBase64Length(last.bytesBase64)! === last.chunkByteCount) return undefined;
  if (last && receipt.digest !== undefined && paging.exhausted && !last.finalPart) return undefined;
  const result: AutomationStudioDatasetCaptureReadbackPage = { capture: { receipt, owner: { runId: owner.runId as string | null }, source: { sourceKey: source.sourceKey, schemaKey: source.schemaKey, mediaType: "application/json", createdAt: source.createdAt, updatedAt: source.updatedAt } }, fragments, page: { nextCursor: paging.nextCursor as string | null, exhausted: paging.exhausted } };
  if (typeof owner.nodeId === "string") result.capture.owner.nodeId = owner.nodeId;
  if (typeof owner.attemptId === "string") result.capture.owner.attemptId = owner.attemptId;
  return result;
}

function continues(previous: AutomationStudioDatasetCaptureReadbackFragment, next: AutomationStudioDatasetCaptureReadbackFragment): boolean {
  const end = previous.byteOffset + captureReadbackBase64Length(previous.bytesBase64)!;
  if (end < previous.chunkByteCount) return next.sequence === previous.sequence && next.byteOffset === end && next.chunkByteCount === previous.chunkByteCount && next.digest === previous.digest && next.recordIndex === previous.recordIndex && next.partIndex === previous.partIndex && next.finalPart === previous.finalPart;
  return next.sequence === previous.sequence + 1 && next.byteOffset === 0 && next.recordIndex === previous.recordIndex + (previous.finalPart ? 1 : 0) && next.partIndex === (previous.finalPart ? 0 : previous.partIndex + 1);
}

function identifier(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9._:-]{1,200}$/u.test(value) && value !== "." && value !== "..";
}

function integer(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
