import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { automationStudioDatasetCaptureReceiptsEqual, parseAutomationStudioDatasetCaptureReadbackPage, type AutomationStudioDatasetCaptureReadbackPage } from "../index.ts";

function fixture(): AutomationStudioDatasetCaptureReadbackPage {
  const bytes = Buffer.from('{"value":"synthetic unicode \u00e9\ud83d\ude42"}');
  const digest = createHash("sha256").update(bytes).digest("hex");
  return { capture: { receipt: { version: 1, captureId: "capture.one", datasetId: "data.one", state: "complete", recordCount: 1, byteCount: bytes.length, chunkCount: 1, digest, exclusions: { count: 0, reasons: [] }, issues: [] }, owner: { runId: null, nodeId: "node.one" }, source: { sourceKey: "source.one", schemaKey: "source.v1", mediaType: "application/json", createdAt: 1, updatedAt: 2 } }, fragments: [{ captureId: "capture.one", sequence: 0, recordIndex: 0, partIndex: 0, finalPart: true, digest, byteOffset: 0, chunkByteCount: bytes.length, bytesBase64: bytes.toString("base64") }], page: { nextCursor: null, exhausted: true } };
}

describe("capture readback boundary", () => {
  it("copies canonical metadata/framing without interpreting arbitrary source bytes", () => {
    const input = fixture();
    const parsed = parseAutomationStudioDatasetCaptureReadbackPage(input);
    expect(parsed).toEqual({ ok: true, page: input });
    input.capture.receipt.issues.push("source.changed");
    input.fragments[0]!.bytesBase64 = "changed";
    if (!parsed.ok) throw new Error("test.invalid_fixture");
    expect(parsed.page.capture.receipt.issues).toEqual([]);
    expect(parsed.page.fragments[0]!.bytesBase64).not.toBe("changed");
  });

  it("accepts original Unicode byte splits and a large single chunk without row/text/depth limits", () => {
    const bytes = Buffer.from(`{"value":"${"\u00e9\ud83d\ude42".repeat(20_000)}"}`);
    const digest = createHash("sha256").update(bytes).digest("hex");
    const page = fixture();
    Object.assign(page.capture.receipt, { byteCount: bytes.length, digest });
    page.fragments = [0, 3].map((offset, index) => ({ ...page.fragments[0]!, digest, byteOffset: offset, chunkByteCount: bytes.length, bytesBase64: (index === 0 ? bytes.subarray(0, 3) : bytes.subarray(3)).toString("base64") }));
    expect(parseAutomationStudioDatasetCaptureReadbackPage(page).ok).toBe(true);
  });

  it("refuses accessors, inherited/extra/symbol fields and sparse arrays without invoking getters", () => {
    let reads = 0;
    const cases: Array<(page: AutomationStudioDatasetCaptureReadbackPage) => void> = [
      page => { Object.defineProperty(page, "capture", { enumerable: true, get() {
        reads += 1;
        throw new Error("private raw sentinel");
      } }); },
      page => { Object.defineProperty(page.capture.receipt, "digest", { enumerable: true, get() {
        reads += 1;
        return "private raw sentinel";
      } }); },
      page => { Object.defineProperty(page.capture.owner, "runId", { enumerable: true, get() {
        reads += 1;
        return null;
      } }); },
      page => { Object.defineProperty(page.capture.source, "schemaKey", { enumerable: true, get() {
        reads += 1;
        return "private raw sentinel";
      } }); },
      page => { Object.defineProperty(page.fragments[0]!, "bytesBase64", { enumerable: true, get() {
        reads += 1;
        return "private raw sentinel";
      } }); },
      page => { Object.defineProperty(page.fragments, "0", { enumerable: true, get() {
        reads += 1;
        return {};
      } }); },
      page => { Object.defineProperty(page.page, "nextCursor", { enumerable: true, get() {
        reads += 1;
        return null;
      } }); },
      page => { Object.setPrototypeOf(page.capture.source, { inherited: true }); },
      page => { Object.defineProperty(page, "unknown", { enumerable: true, get() {
        reads += 1;
        return "private raw sentinel";
      } }); },
      page => { Object.defineProperty(page, Symbol("untrusted"), { value: 1 }); },
      page => { delete page.fragments[0]; }
    ];
    for (const alter of cases) {
      const page = fixture();
      alter(page);
      expect(parseAutomationStudioDatasetCaptureReadbackPage(page)).toEqual({ ok: false, issues: ["capture.invalid_readback_page"] });
    }
    expect(reads).toBe(0);
  });

  it("refuses malformed counts, canonical base64, framing, byte offsets and false exhaustion", () => {
    const cases: Array<(page: AutomationStudioDatasetCaptureReadbackPage) => void> = [
      page => { page.capture.receipt.recordCount = 2; },
      page => { page.capture.receipt.chunkCount = -1; },
      page => { page.capture.receipt.digest = "private raw sentinel"; },
      page => { page.fragments[0]!.bytesBase64 = "Zh=="; },
      page => { page.fragments[0]!.byteOffset = 1; },
      page => { page.fragments[0]!.chunkByteCount = 1; },
      page => { page.fragments[0]!.finalPart = false; },
      page => { page.fragments[0]!.sequence = 1; },
      page => { page.fragments[0]!.captureId = "capture.foreign"; },
      page => { page.page.nextCursor = "cursor"; },
      page => { page.page = { nextCursor: "cursor", exhausted: false }; },
      page => { page.fragments = []; }
    ];
    for (const alter of cases) {
      const page = fixture();
      alter(page);
      expect(parseAutomationStudioDatasetCaptureReadbackPage(page).ok).toBe(false);
    }
  });

  it("keeps writing and failed partial-record snapshots explicit without inventing a digest", () => {
    for (const state of ["incomplete", "failed"] as const) {
      const page = fixture();
      page.capture.receipt.state = state;
      page.capture.receipt.issues = [state === "incomplete" ? "capture.writing" : "source.changed"];
      page.capture.receipt.recordCount = 0;
      delete page.capture.receipt.digest;
      page.fragments[0]!.finalPart = false;
      expect(parseAutomationStudioDatasetCaptureReadbackPage(page)).toEqual({ ok: true, page });
    }
  });

  it("compares canonical receipts by exact values and array order, not object-key order", () => {
    const left = fixture().capture.receipt;
    left.state = "incomplete";
    left.issues = ["source.one", "source.two"];
    const right = Object.fromEntries(Object.entries(left).reverse());
    expect(automationStudioDatasetCaptureReceiptsEqual(left, right)).toBe(true);
    expect(automationStudioDatasetCaptureReceiptsEqual(left, { ...left, issues: [...left.issues].reverse() })).toBe(false);
    expect(automationStudioDatasetCaptureReceiptsEqual(left, { ...left, byteCount: left.byteCount + 1 })).toBe(false);
    let reads = 0;
    Object.defineProperty(right, "state", { get() {
      reads += 1;
      throw new Error("private raw sentinel");
    }, enumerable: true });
    expect(automationStudioDatasetCaptureReceiptsEqual(left, right)).toBe(false);
    expect(reads).toBe(0);
  });
});
