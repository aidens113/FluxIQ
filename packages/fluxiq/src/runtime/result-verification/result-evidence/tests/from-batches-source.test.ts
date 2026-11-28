import { describe, expect, it } from "vitest";
import type { AutomationStudioRecordSourceLineage } from "@fluxiq/contracts/records";
import type { JsonObject } from "../../../../core/index.ts";
import { captureFixture } from "../../../../engine/automation/records/source/tests/fixtures.ts";
import { automationStudioResultEvidenceFromBatches } from "../from-batches.ts";

const page = { source: "read.one", step: "reader", version: 1, conditions: [], fields: {}, rows: [{ value: 1 }], kept: 1, invalidCount: 0 };
function batch(source: AutomationStudioRecordSourceLineage) {
  return { datasetId: "answer", batchKey: "read/read.one", source, evidence: { pages: [page], coverage: [], working: [], looks: [] } as JsonObject };
}

describe("exact producer capture lineage", () => {
  it.each(["incomplete", "failed", "legacy_unknown"] as const)("does not upgrade %s lineage because typed rows validate", sourceState => {
    const fixture = captureFixture(['{"value":1}']);
    const source: AutomationStudioRecordSourceLineage = sourceState === "legacy_unknown" ? { datasetCaptures: [], sourceState } : { datasetCaptures: [fixture.receipt], recordsCapture: fixture.ref, sourceState };
    const result = automationStudioResultEvidenceFromBatches({ datasets: ["answer"], entries: [batch(source)] });
    expect(result.pages[0]?.sourceCapture?.sourceState).toBe(sourceState);
    expect(result.pages[0]?.rows).toEqual([{ value: 1 }]);
    expect(result.pages[0]?.invalidCount).toBe(0);
  });
  it("does not invent per-page capture associations from a publication aggregate", () => {
    const fixture = captureFixture(['{"value":1}']);
    const source: AutomationStudioRecordSourceLineage = { datasetCaptures: [fixture.receipt], recordsCapture: fixture.ref, sourceState: "complete" };
    const result = automationStudioResultEvidenceFromBatches({ datasets: ["answer"], entries: [{ ...batch(source), batchKey: "result/1" }] });
    expect(result.pages[0]).not.toHaveProperty("sourceCapture");
  });
  it("refuses conflicting immutable receipts for the same producer capture", () => {
    const fixture = captureFixture(['{"value":1}']);
    const source: AutomationStudioRecordSourceLineage = { datasetCaptures: [fixture.receipt], recordsCapture: fixture.ref, sourceState: "complete" };
    const entry = batch(source);
    entry.evidence.pages = [{ ...page, sourceCapture: { ...source, datasetCaptures: [{ ...fixture.receipt, recordCount: 2 }] } }];
    expect(() => automationStudioResultEvidenceFromBatches({ datasets: ["answer"], entries: [entry] })).toThrow("capture.lineage_conflict");
  });
});
