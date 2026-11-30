import { expect, it } from "vitest";
import { createResultDataGraphSource, prepareResultDataGraphSource } from "../index.ts";
import { binding, sealedRead } from "../../tests/index.ts";
import { automationStudioDatasetCaptureData } from "../../../records/source/index.ts";

it("selects each complete occurrence once before ordered aggregation and retains every original", async () => {
  const first = await sealedRead([{ value: 1 }, { value: 2 }, { value: 3 }], "capture.first", { sort: [{ field: "value", order: "desc" }], limit: 2 });
  const second = await sealedRead([{ value: 4 }, { value: 5 }, { value: 6 }], "capture.second", { sort: [{ field: "value", order: "desc" }], limit: 2 });
  const schema = { schemaVersion: "0.1" as const, fields: [{ id: "value", label: "Value", valueType: "number" as const }] };
  const capability = createResultDataGraphSource({ binding, occurrences: [{ occurrenceId: "first", read: first, schema }, { occurrenceId: "second", read: second, schema }] });
  const prepared = prepareResultDataGraphSource(capability, binding, "read", "run", 0);
  expect(prepared.records.map(record => record.data.value)).toEqual([3, 2, 6, 5]);
  expect(prepared.records[0]?.lineage[1]?.source).toEqual({ kind: "derived", from: ["/2"] });
  expect(prepared.records.every(record => Object.getOwnPropertySymbols(record.data).length === 0)).toBe(true);
  expect(prepared.summary).toMatchObject({ occurrenceCount: 2, originalRecordCount: 6, selectedRecordCount: 4 });
  expect(prepared.summary.source.datasetCaptures.map(receipt => receipt.captureId)).toEqual(["capture.first", "capture.second"]);
  expect(prepared.summary.source.recordsCapture).toBeUndefined();
  expect(automationStudioDatasetCaptureData.of(first)?.records).toHaveLength(3);
  expect(automationStudioDatasetCaptureData.of(second)?.records).toHaveLength(3);
});

it("requires explicit nonduplicate trusted occurrences while accepting an executed zero-row capture", async () => {
  const read = await sealedRead([]);
  expect(() => createResultDataGraphSource({ binding, occurrences: [] })).toThrow("data_graph.source_occurrences_required");
  expect(() => createResultDataGraphSource({ binding, occurrences: [{ occurrenceId: "one", read }, { occurrenceId: "one", read }] })).toThrow("data_graph.source_occurrence_duplicate");
  expect(() => createResultDataGraphSource({ binding, occurrences: [{ occurrenceId: "one", read: JSON.parse(JSON.stringify(read)) }] })).toThrow("data_graph.source_unverified");
  const token = createResultDataGraphSource({ binding, occurrences: [{ occurrenceId: "one", read }] });
  expect(prepareResultDataGraphSource(token, binding, "read", "run", 0).summary).toMatchObject({ occurrenceCount: 1, originalRecordCount: 0, selectedRecordCount: 0 });
  expect(() => prepareResultDataGraphSource(structuredClone(token), binding, "read", "run", 0)).toThrow("data_graph.source_binding_mismatch");
  expect(() => prepareResultDataGraphSource(token, { ...binding, stepKey: "other" }, "read", "run", 0)).toThrow("data_graph.source_binding_mismatch");
});

it("applies authored dedupe/sort/limit once per occurrence without deduplicating selected rows across reads", async () => {
  const selection = { dedupe: { by: ["value"] }, sort: [{ field: "value", order: "desc" as const }], limit: 1 };
  const first = await sealedRead([{ value: 1 }, { value: 1 }, { value: 2 }], "capture.first", selection);
  const second = await sealedRead([{ value: 1 }, { value: 1 }, { value: 2 }], "capture.second", selection);
  const schema = { schemaVersion: "0.1" as const, fields: [{ id: "value", label: "Value", valueType: "number" as const }] };
  const prepared = prepareResultDataGraphSource(createResultDataGraphSource({ binding, occurrences: [{ occurrenceId: "first", read: first, schema }, { occurrenceId: "second", read: second, schema }] }), binding, "read", "run", 0);
  expect(prepared.records.map(record => record.data.value)).toEqual([2, 2]);
  expect(prepared.records.map(record => record.lineage[0]?.source)).toEqual([{ kind: "read", readId: "first" }, { kind: "read", readId: "second" }]);
  expect(prepared.summary).toMatchObject({ originalRecordCount: 6, selectedRecordCount: 2, occurrenceCount: 2 });
  expect(prepared.summary.occurrences.map(occurrence => occurrence.selectedRecordCount)).toEqual([1, 1]);
});

it("applies explicit source handling without a row selection and preserves complete originals and unrelated equal values", async () => {
  const schema = { schemaVersion: "0.1" as const, fields: [{ id: "secret", label: "Secret", valueType: "string" as const, handling: "exclude" as const }, { id: "ordinary", label: "Ordinary", valueType: "string" as const }] };
  for (const selection of [undefined, {}]) {
    const read = await sealedRead([{ secret: "equal_value", ordinary: "equal_value", undeclared: true }], "capture.handling", selection);
    const capability = createResultDataGraphSource({ binding, occurrences: [{ occurrenceId: "read", read, schema }] });
    const prepared = prepareResultDataGraphSource(capability, binding, "read", "run", 0);
    expect(prepared.records.map(record => record.data)).toEqual([{ ordinary: "equal_value", undeclared: true }]);
    expect(automationStudioDatasetCaptureData.of(read)?.records).toEqual([{ secret: "equal_value", ordinary: "equal_value", undeclared: true }]);
    expect(prepared.records[0]?.lineage[1]?.source).toEqual({ kind: "derived", from: ["/0"] });
    expect(Object.getOwnPropertySymbols(prepared.records[0]!.data)).toEqual([]);
    const withoutSchema = prepareResultDataGraphSource(createResultDataGraphSource({ binding, occurrences: [{ occurrenceId: "read", read }] }), binding, "read", "run", 0);
    expect(withoutSchema.records[0]?.data).toEqual({ secret: "equal_value", ordinary: "equal_value", undeclared: true });
  }
  const selected = await sealedRead([{ secret: "complete", ordinary: "kept" }], "capture.requires_schema", { limit: 1 });
  expect(() => createResultDataGraphSource({ binding, occurrences: [{ occurrenceId: "read", read: selected }] })).toThrow("data_graph.selection_schema_required");
  const encrypted = { schemaVersion: "0.1" as const, fields: [{ id: "secret", label: "Secret", valueType: "string" as const, handling: "encrypt" as const }] };
  const read = await sealedRead([{ secret: "complete" }]);
  expect(() => createResultDataGraphSource({ binding, occurrences: [{ occurrenceId: "read", read, schema: encrypted }] })).toThrow("data_graph.source_schema_invalid");
});
