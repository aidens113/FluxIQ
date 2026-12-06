import { describe, expect, it } from "vitest";
import { automationStudioResultEvidenceScreen } from "../index.ts";
import type { AutomationStudioResultEvidenceBundle } from "../types.ts";
import { automationStudioDatasetCaptureData } from "../../../../engine/automation/records/source/index.ts";
import { captureFixture } from "../../../../engine/automation/records/source/tests/fixtures.ts";

function bundle(): AutomationStudioResultEvidenceBundle {
  const rows = Array.from({ length: 80 }, (_, index) => ({ title: `Record ${index}`, detail: index === 79 ? "Source words ".repeat(200) : "Whole" }));
  return {
    pages: [{ source: "read.one", step: "reader", position: 2, version: 3, conditions: [{ field: "available", is: "present" }], fields: { title: "title_field" }, listKey: "list.one", place: "page=1", kept: rows.length, rows, carried: true, leftOut: { sets: [{ kind: "alone", conditions: [0], rows: [{ title: "Left out", detail: "Reason words ".repeat(200) }] }] } }],
    coverage: [{ step: "reader", version: 3, places: ["page=1"], first: "read", last: { place: "page=1", paging: { verdict: "ended", reason: "No following page" } } }],
    answerContract: { columns: ["title"] }, working: [{ step: "working", kept: 5 }], looks: []
  };
}

describe("the shared judge evidence screen", () => {
  it("never invokes source rows/private metadata accessors before producing reference-only diagnostics", () => {
    const fixture = captureFixture(['{"value":1}']);
    let invoked = 0;
    const hostile = { ...bundle().pages[0]!, sourceCapture: { recordsCapture: fixture.ref, datasetCaptures: [fixture.receipt], sourceState: "complete" }, sourceStage: "processed", kept: 37 };
    Object.defineProperty(hostile, "rows", { enumerable: true, get: () => {
      invoked += 1;
      throw new Error("PRIVATE_GETTER_SENTINEL");
    } });
    Object.defineProperty(hostile, "private", { enumerable: true, get: () => {
      invoked += 1;
      return "PRIVATE_GETTER_SENTINEL";
    } });
    const result = automationStudioResultEvidenceScreen({ ...bundle(), pages: [hostile] }, []);
    expect(invoked).toBe(0);
    expect(result.value.pages).toMatchObject([{ rows: [], sourcePreview: { totalCount: 37, shownCount: 0, omittedCount: 37, stage: "unknown" } }]);
    expect(JSON.stringify(result)).not.toContain("PRIVATE_GETTER_SENTINEL");
  });
  it("projects raw source pages to references/counts and requires sealed authority for processed rows", () => {
    const fixture = captureFixture(['{"value":"RAW_SOURCE_SENTINEL"}']);
    const page = { ...bundle().pages[0]!, rows: [{ title: "RAW_SOURCE_SENTINEL" }], kept: 1, sourceCapture: { recordsCapture: fixture.ref, datasetCaptures: [fixture.receipt], sourceState: "complete" as const }, sourceStage: "read" as const };
    automationStudioDatasetCaptureData.stage(page, "read");
    const internal = { ...bundle(), pages: [page] };
    const screened = automationStudioResultEvidenceScreen(internal, []);
    expect(screened.value.pages).toMatchObject([{ rows: [], sourceCapture: { recordsCapture: fixture.ref }, sourcePreview: { totalCount: 1, shownCount: 0, omittedCount: 1, requiresInspection: true } }]);
    expect(JSON.stringify(screened)).not.toContain("RAW_SOURCE_SENTINEL");
    expect(internal.pages[0]?.rows).toHaveLength(1);
    const forged = JSON.parse(JSON.stringify({ ...internal, pages: [{ ...page, sourceStage: "processed" }] }));
    expect(JSON.stringify(automationStudioResultEvidenceScreen(forged, []))).not.toContain("RAW_SOURCE_SENTINEL");
    const processed = { ...page, rows: [{ title: "Authored processed result" }], sourceStage: "processed" as const };
    automationStudioDatasetCaptureData.stage(processed, "processed");
    expect(automationStudioResultEvidenceScreen({ ...internal, pages: [processed] }, []).value.pages).toMatchObject([{ rows: [{ title: "Authored processed result" }] }]);
  });

  it("screens a complete deep processed JSON value without recursive loss", () => {
    let nested: unknown = "complete ".repeat(12000);
    for (let index = 0; index < 12000; index += 1) nested = { next: nested };
    const result = automationStudioResultEvidenceScreen({ processed: nested }, []);
    let current: unknown = result.value.processed;
    for (let index = 0; index < 12000; index += 1) current = (current as { next: unknown }).next;
    expect(current).toBe("complete ".repeat(12000));
    expect(result.withheld).toBe(false);
  });
  it("keeps every safe source row, long value and provenance field whole", () => {
    const original = bundle();
    expect(automationStudioResultEvidenceScreen(original, [])).toEqual({ value: original, withheld: false });
    expect(original.pages[0]?.rows).toHaveLength(80);
  });

  it("withholds denied keys and credential-shaped cells without losing safe siblings or page identity", () => {
    const original = bundle();
    const secret = "sk-abcdefghij0123456789abcd";
    const page = original.pages[0]!;
    const screened = automationStudioResultEvidenceScreen({ ...original, pages: [{ ...page, rows: [{ title: "Safe record", headers: "forbidden source value", detail: secret }], kept: 1 }] }, ["headers"]);
    expect(screened.withheld).toBe(true);
    expect(screened.value.pages).toMatchObject([{ source: "read.one", step: "reader", version: 3, place: "page=1", rows: [{ title: "Safe record", detail: "(withheld)" }] }]);
    expect(JSON.stringify(screened)).not.toContain(secret);
    expect(JSON.stringify(screened)).not.toContain("forbidden source value");
    expect(screened.value.coverage).toEqual(original.coverage);
  });

  it("preserves non-zero sourcePreview count and read stage when screened again after JSON serialization", () => {
    const fixture = captureFixture(['{"value":"RAW_ONE"}', '{"value":"RAW_TWO"}']);
    const page = {
      ...bundle().pages[0]!,
      rows: [{ title: "RAW_ONE" }, { title: "RAW_TWO" }],
      kept: 2,
      sourceCapture: { recordsCapture: fixture.ref, datasetCaptures: [fixture.receipt], sourceState: "complete" as const },
      sourceStage: "read" as const
    };
    automationStudioDatasetCaptureData.stage(page, "read");
    const first = automationStudioResultEvidenceScreen({ ...bundle(), pages: [page] }, []);
    expect(first.value.pages).toMatchObject([{ rows: [], sourceStage: "read", sourcePreview: { totalCount: 2, shownCount: 0, omittedCount: 2, requiresInspection: true, stage: "read" } }]);
    const second = automationStudioResultEvidenceScreen(JSON.parse(JSON.stringify(first.value)) as AutomationStudioResultEvidenceBundle, []);
    expect(second.value.pages).toMatchObject([{ rows: [], sourceStage: "read", sourcePreview: { totalCount: 2, shownCount: 0, omittedCount: 2, requiresInspection: true, stage: "read" } }]);
    expect(JSON.stringify(second)).not.toContain("RAW_ONE");
  });
});
