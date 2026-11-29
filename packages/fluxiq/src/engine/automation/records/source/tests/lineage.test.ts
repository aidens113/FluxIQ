import { describe, expect, it } from "vitest";
import { automationStudioRecordSourceLineage } from "../lineage.ts";
import { captureFixture } from "./fixtures.ts";

describe("durable source lineage metadata", () => {
  it("keeps every distinct original and conservatively preserves coverage gaps", () => {
    const first = captureFixture(['{"value":1}']);
    const second = { ...first.receipt, captureId: "capture.other", state: "incomplete" as const, exclusions: { count: 1, reasons: ["source.changed"] }, issues: ["capture.source_incomplete"] };
    const merged = automationStudioRecordSourceLineage.merge([
      { datasetCaptures: [first.receipt], recordsCapture: first.ref, sourceState: "complete" },
      { datasetCaptures: [second], sourceState: "incomplete" },
      { datasetCaptures: [first.receipt], sourceState: "complete" }
    ]);
    expect(merged.datasetCaptures).toHaveLength(2);
    expect(merged.sourceState).toBe("incomplete");
    expect(merged.datasetCaptures[1]?.exclusions.count).toBe(1);
    expect(automationStudioRecordSourceLineage.merge([undefined]).sourceState).toBe("legacy_unknown");
    expect(automationStudioRecordSourceLineage.merge([{ datasetCaptures: [first.receipt], sourceState: "legacy_unknown" }]).sourceState).toBe("legacy_unknown");
    expect(automationStudioRecordSourceLineage.merge([{ datasetCaptures: [{ ...first.receipt, state: "failed" }], sourceState: "complete" }]).sourceState).toBe("failed");
  });

  it("rejects conflicting same-ID receipts and malformed metadata without granting authority", () => {
    const fixture = captureFixture(['{"value":1}']);
    const source = { datasetCaptures: [fixture.receipt], recordsCapture: fixture.ref, sourceState: "complete" as const };
    expect(() => automationStudioRecordSourceLineage.merge([source, { ...source, datasetCaptures: [{ ...fixture.receipt, recordCount: 2 }] }])).toThrow("capture.lineage_conflict");
    expect(automationStudioRecordSourceLineage.read({ ...source, extra: "SOURCE_SENTINEL" })).toBeUndefined();
    expect(automationStudioRecordSourceLineage.read({ ...source, recordsCapture: { ...fixture.ref, captureId: "foreign" } })).toBeUndefined();
    const read = automationStudioRecordSourceLineage.read(source)!;
    fixture.receipt.exclusions.reasons.push("changed");
    expect(read.datasetCaptures[0]?.exclusions.reasons).toEqual([]);
    expect(Object.isFrozen(read.datasetCaptures[0])).toBe(true);
  });
});
