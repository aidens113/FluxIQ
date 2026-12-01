// The one reader of the rows a read kept: the private capture first, the evidence path for answers recorded before it.
import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../core/index.ts";
import { automationStudioDatasetCaptureData } from "../../../../engine/automation/records/source/index.ts";
import { captureFixture } from "../../../../engine/automation/records/source/tests/fixtures.ts";
import { automationStudioLlmKeptRows } from "../index.ts";

const capture = (records: JsonObject[], selected?: JsonObject[]) => automationStudioDatasetCaptureData.attach(
  { evidence: { said: `${records.length} records` } },
  { records, recordsCapture: captureFixture(["{}"]).ref, datasetCaptures: [], sourceState: "complete" },
  selected ? { records: selected } : {},
  "read"
);

describe("the rows a read kept", () => {
  it("are the captured rows, every one of them, when the evidence names none", () => {
    const rows = Array.from({ length: 300 }, (_, index) => ({ name: `row ${index}` }));
    expect(automationStudioLlmKeptRows(capture(rows), "read.extracted")).toHaveLength(300);
  });

  it("are the selected rows where the capture holds a selection", () => {
    expect(automationStudioLlmKeptRows(capture([{ name: "a" }, { name: "b" }], [{ name: "b" }]), undefined)).toEqual([{ name: "b" }]);
  });

  it("come from the capture ahead of any rows the evidence holds", () => {
    const answer = capture([{ name: "captured" }]);
    const result = Object.assign(answer, { evidence: { read: { extracted: [{ name: "in evidence" }] } } });
    expect(automationStudioLlmKeptRows(result, "read.extracted")).toEqual([{ name: "captured" }]);
  });

  it("are read from the evidence for an answer recorded before the capture", () => {
    expect(automationStudioLlmKeptRows({ evidence: { read: { extracted: [{ name: "old" }] } } }, "read.extracted")).toEqual([{ name: "old" }]);
    expect(automationStudioLlmKeptRows({ evidence: { readRows: { rows: [{ name: "replayed" }] } } }, undefined)).toEqual([{ name: "replayed" }]);
  });

  it("are none when neither place holds a list", () => {
    expect(automationStudioLlmKeptRows({ evidence: { said: "nothing" } }, "read.extracted")).toBeUndefined();
    expect(automationStudioLlmKeptRows({ evidence: "words" }, "read.extracted")).toBeUndefined();
    expect(automationStudioLlmKeptRows({ evidence: { read: { extracted: [] } } }, "a.b.c")).toBeUndefined();
  });
});
