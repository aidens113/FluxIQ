import { describe, expect, it } from "vitest";
import type { AutomationStudioRecordSchema } from "@fluxiq/contracts/records";
import { automationStudioDatasetCaptureData, readAutomationStudioDatasetCaptureRecords } from "../../../../../../engine/automation/records/source/index.ts";
import { captureFixture } from "../../../../../../engine/automation/records/source/tests/fixtures.ts";
import { automationStudioLlmEvidenceParseToolExecutionResult } from "../../../../../../runtime/llm/index.ts";
import { automationStudioAnswerFirstRowSink } from "../row-sink.ts";
import { call, READ_ROWS_KEY, stubStore } from "./support.ts";

const schema: AutomationStudioRecordSchema = { schemaVersion: "0.1", fields: [{ id: "value", label: "Value", valueType: "number" }] };

describe("private complete exploration data", () => {
  it("survives real result wrappers and parsing while preview size cannot change computed selected rows", async () => {
    const fixture = captureFixture(Array.from({ length: 10002 }, (_, value) => JSON.stringify({ value })));
    const read = await readAutomationStudioDatasetCaptureRecords({ reader: fixture.reader, recordsCapture: fixture.ref, datasetCaptures: [fixture.receipt] });
    for (const preview of [[], [{ value: 0 }]]) {
      const store = stubStore();
      const sink = automationStudioAnswerFirstRowSink({ runId: "run.source", readRowsKey: READ_ROWS_KEY, onRecordBatch: store.onRecordBatch });
      const original = automationStudioDatasetCaptureData.attach({ kind: "llm_evidence_tool_execution" as const, effectApplied: false, evidence: { read: { extracted: preview, totalCount: 10002, sampledCount: preview.length } }, recordSchema: schema }, { ...read, selection: { limit: 2, sort: [{ field: "value", order: "desc" }] } });
      const wrapper = { ...original, outputs: { ...original.outputs } };
      const parsed = automationStudioLlmEvidenceParseToolExecutionResult(wrapper, "observe")!;
      const { draft, ...execution } = parsed;
      const result = { kind: "llm_evidence_tool_execution" as const, ...execution, ...(draft === undefined ? {} : { draft }) };
      expect(automationStudioDatasetCaptureData.of(result)?.records).toHaveLength(10002);
      expect(JSON.stringify(result)).not.toContain('"value":10001');
      const stored = await sink.fromCall(call("capture"), result);
      expect(stored?.rows).toEqual([{ value: 10001 }, { value: 10000 }]);
      expect(store.batches[0]?.source).toMatchObject({ sourceState: "complete", recordsCapture: fixture.ref, selection: { limit: 2 } });
      expect(store.batches[0]?.source?.datasetCaptures[0]?.recordCount).toBe(10002);
    }
  });

  it("rehydrates serialized durable refs through the actual authorized reader", async () => {
    const fixture = captureFixture(['{"value":7}', '{"value":8}']);
    const data = await readAutomationStudioDatasetCaptureRecords({ reader: fixture.reader, recordsCapture: fixture.ref, datasetCaptures: [fixture.receipt] });
    const original = automationStudioDatasetCaptureData.attach({ kind: "llm_evidence_tool_execution" as const, effectApplied: false, evidence: { read: { totalCount: 2, sampledCount: 0 } }, recordSchema: schema }, data);
    const serialized = JSON.parse(JSON.stringify(original));
    expect(automationStudioDatasetCaptureData.of(serialized)).toBeUndefined();
    const store = stubStore();
    const sink = automationStudioAnswerFirstRowSink({ runId: "run.restored", onRecordBatch: store.onRecordBatch, datasetCaptureReader: fixture.reader });
    expect((await sink.fromCall(call("restored"), serialized))?.rows).toEqual([{ value: 7 }, { value: 8 }]);
    expect(automationStudioDatasetCaptureData.of(serialized)?.records).toHaveLength(2);
  });

  it("keeps a generic opaque graph capture private without inferring an answer table", async () => {
    const fixture = captureFixture(['{"format":"opaque.graph","nodes":[{"text":"COMPLETE_PRIVATE_GRAPH"}]}']);
    const data = await readAutomationStudioDatasetCaptureRecords({ reader: fixture.reader, recordsCapture: fixture.ref, datasetCaptures: [fixture.receipt] });
    const result = automationStudioDatasetCaptureData.attach({ kind: "llm_evidence_tool_execution" as const, effectApplied: false, evidence: { countKind: "root_occurrences", sampledCount: 0, totalCount: 1 } }, data);
    const store = stubStore();
    const sink = automationStudioAnswerFirstRowSink({ runId: "run.graph", onRecordBatch: store.onRecordBatch });
    expect(await sink.fromCall(call("graph"), result)).toBeUndefined();
    expect(store.batches).toHaveLength(0);
    expect(automationStudioDatasetCaptureData.of(result)?.records[0]?.format).toBe("opaque.graph");
    expect(JSON.stringify(result)).not.toContain("COMPLETE_PRIVATE_GRAPH");
  });
});
