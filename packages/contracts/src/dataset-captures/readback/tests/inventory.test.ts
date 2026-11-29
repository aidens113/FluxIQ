import { describe, expect, it } from "vitest";
import { parseAutomationStudioDatasetCaptureInventoryPage, type AutomationStudioDatasetCaptureInventoryPage } from "../index.ts";

function fixture(): AutomationStudioDatasetCaptureInventoryPage {
  return { captures: [{ receipt: { version: 1, captureId: "capture.one", datasetId: "data.one", state: "incomplete", recordCount: 0, byteCount: 0, chunkCount: 0, exclusions: { count: 0, reasons: [] }, issues: ["capture.writing"] }, owner: { runId: null }, source: { sourceKey: "source.one", schemaKey: "source.hierarchy.v1", mediaType: "application/json", createdAt: 1, updatedAt: 1 } }], checkpoint: "opaque.checkpoint", page: { nextCursor: null, exhausted: true } };
}

describe("strict capture metadata inventory", () => {
  it("retains nullable writing/failed metadata and admits truthful empty inventories", () => {
    const page = fixture();
    expect(parseAutomationStudioDatasetCaptureInventoryPage(page)).toEqual({ ok: true, page });
    page.captures[0]!.receipt.state = "failed";
    expect(parseAutomationStudioDatasetCaptureInventoryPage(page).ok).toBe(true);
    page.captures = [];
    expect(parseAutomationStudioDatasetCaptureInventoryPage(page).ok).toBe(true);
    page.page = { nextCursor: "cursor", exhausted: false };
    expect(parseAutomationStudioDatasetCaptureInventoryPage(page).ok).toBe(false);
  });

  it("refuses duplicate heads, unknown raw fields, malformed paging and hostile metadata getters", () => {
    let reads = 0;
    const cases: Array<(page: AutomationStudioDatasetCaptureInventoryPage) => void> = [
      page => { page.captures.push(page.captures[0]!); },
      page => { page.page.nextCursor = "cursor"; },
      page => { page.checkpoint = ""; },
      page => { Object.defineProperty(page.captures[0]!, "raw", { value: "private raw sentinel", enumerable: true }); },
      page => { Object.defineProperty(page.captures[0]!.source, "sourceKey", { enumerable: true, get() {
        reads += 1;
        throw new Error("private raw sentinel");
      } }); },
      page => { Object.defineProperty(page, "checkpoint", { enumerable: true, get() {
        reads += 1;
        throw new Error("private raw sentinel");
      } }); }
    ];
    for (const alter of cases) {
      const page = fixture();
      alter(page);
      expect(parseAutomationStudioDatasetCaptureInventoryPage(page)).toEqual({ ok: false, issues: ["capture.invalid_inventory_page"] });
    }
    expect(reads).toBe(0);
  });
});
