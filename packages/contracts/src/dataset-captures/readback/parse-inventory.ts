import type { AutomationStudioDatasetCaptureInventoryPage } from "./inventory.ts";
import { captureReadbackDataRecord } from "./data-record.ts";
import { captureReadbackDataArray } from "./data-array.ts";
import { captureReadbackMetadata } from "./metadata.ts";

/** Strict metadata-only inventory boundary, without evaluating hostile getters. */
export function parseAutomationStudioDatasetCaptureInventoryPage(value: unknown): { ok: true; page: AutomationStudioDatasetCaptureInventoryPage } | { ok: false; issues: ["capture.invalid_inventory_page"] } {
  try {
    const root = captureReadbackDataRecord(value, ["captures", "checkpoint", "page"]);
    const page = captureReadbackDataRecord(root?.page, ["nextCursor", "exhausted"]);
    const items = captureReadbackDataArray(root?.captures);
    if (!root || !page || !items || !token(root.checkpoint) || typeof page.exhausted !== "boolean" || page.nextCursor !== null && !token(page.nextCursor) || page.exhausted !== (page.nextCursor === null)) return invalid();
    const captures: AutomationStudioDatasetCaptureInventoryPage["captures"] = [];
    const seen = new Set<string>();
    for (const item of items) {
      const capture = captureReadbackMetadata(item);
      if (!capture || seen.has(capture.receipt.captureId)) return invalid();
      seen.add(capture.receipt.captureId);
      captures.push(capture);
    }
    if (captures.length === 0 && !page.exhausted) return invalid();
    return { ok: true, page: { captures, checkpoint: root.checkpoint, page: { nextCursor: page.nextCursor as string | null, exhausted: page.exhausted } } };
  } catch { return invalid(); }
}

function invalid(): { ok: false; issues: ["capture.invalid_inventory_page"] } {
  return { ok: false, issues: ["capture.invalid_inventory_page"] };
}

function token(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 4096;
}
