import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../../../../../core/index.ts";
import type { AutomationStudioResultEvidenceBundle, AutomationStudioResultEvidencePage } from "../../../../../../../../runtime/result-verification/index.ts";
import { automationStudioDatasetCaptureData, copyAutomationStudioRecordEvidenceJson } from "../../../../../../../../engine/automation/records/source/index.ts";
import { captureFixture } from "../../../../../../../../engine/automation/records/source/tests/fixtures.ts";
import { readAutomationStudioAnswerFirstResultEvidence } from "../../../read-evidence.ts";
import { automationStudioAnswerFirstResultSourceState } from "../../../source-state.ts";

function page(): AutomationStudioResultEvidencePage {
  return { source: "read.one", step: "reader", version: 1, conditions: [], fields: {}, kept: 1, rows: [{ value: 1 }], invalidCount: 0, place: "page=1", where: "fixture" };
}
const bundle = (value: AutomationStudioResultEvidencePage): AutomationStudioResultEvidenceBundle => ({ pages: [value], coverage: [], working: [], looks: [] });

describe("retained complete source evidence", () => {
  it("copies and restores deep JSON while retaining only actual opaque stage authority", () => {
    let nested: unknown = "complete ".repeat(12000);
    for (let index = 0; index < 12000; index += 1) nested = { next: nested };
    const original = page();
    original.rows = [{ value: nested } as JsonObject];
    original.sourceStage = "processed";
    automationStudioDatasetCaptureData.stage(original, "processed");
    const copied = copyAutomationStudioRecordEvidenceJson(bundle(original));
    const restored = readAutomationStudioAnswerFirstResultEvidence(copied)!;
    expect(automationStudioDatasetCaptureData.stageOf(restored.pages[0])).toBe("processed");
    let value: unknown = restored.pages[0]!.rows[0]!.value;
    for (let index = 0; index < 12000; index += 1) value = (value as { next: unknown }).next;
    expect(value).toBe("complete ".repeat(12000));
    expect(automationStudioDatasetCaptureData.stageOf(readAutomationStudioAnswerFirstResultEvidence({ ...bundle(page()), pages: [{ ...page(), sourceStage: "processed" }] })?.pages[0])).toBeUndefined();
  });

  it("keeps incomplete source coverage unresolved and replaces it only with complete actual lineage", () => {
    const fixture = captureFixture(['{"value":1}']);
    const original = { ...page(), sourceCapture: { recordsCapture: fixture.ref, datasetCaptures: [fixture.receipt], sourceState: "incomplete" as const } };
    const replacements: AutomationStudioResultEvidencePage[] = [];
    const state = automationStudioAnswerFirstResultSourceState((_from, to) => { replacements.push(to); });
    state.validate(bundle(original), new Map([[original.source, "answer"]]));
    expect(state.reason()).toContain("source coverage incomplete");
    const read = { source: "fresh", version: { conditions: [], fields: {} }, kept: [{ value: 1 }], invalidCount: 0, place: "page=1", where: "fixture", sourceCapture: original.sourceCapture };
    expect(state.replace("reader", read, "answer")).toBeUndefined();
    const receipt = { ...fixture.receipt, captureId: "capture.fresh" };
    const fresh = { ...read, sourceCapture: { recordsCapture: { ...fixture.ref, captureId: receipt.captureId }, datasetCaptures: [receipt], sourceState: "complete" as const } };
    automationStudioDatasetCaptureData.stage(fresh, "read");
    expect(state.replace("reader", fresh, "answer")).toBe(1);
    expect(state.reason()).toBeUndefined();
    expect(replacements[0]?.sourceCapture?.recordsCapture?.captureId).toBe("capture.fresh");
    expect(automationStudioDatasetCaptureData.stageOf(replacements[0])).toBe("read");
  });
});
