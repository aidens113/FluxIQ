import { describe, expect, it, vi } from "vitest";
import type { JsonObject, JsonValue } from "../../../core/index.ts";
import type { AutomationNodePort } from "../../../components/automation/index.ts";
import type { AutomationStudioRecordBatch } from "../contracts.ts";
import { runAutomationStudioGraph } from "../graph-run.ts";
import { automationStudioDatasetCaptureData, bindAutomationStudioDatasetCaptureSource, readAutomationStudioDatasetCaptureRecords } from "../records/source/index.ts";
import { captureAutomationStudioRecordBatch } from "../records/index.ts";
import { automationStudioRunState } from "../state/index.ts";
import { automationStudioRuntimeRepeatCheckpoint } from "../repeat/index.ts";
import { captureFixture } from "../records/source/tests/fixtures.ts";
import type { AutomationStudioFlowDocument } from "./fixture-contracts.ts";

const routes: AutomationNodePort[] = [{ id: "success", label: "Success", valueType: "any", role: "success" }];
const flow: AutomationStudioFlowDocument = {
  schemaVersion: "0.1", flowId: "flow.source", ownerKind: "task", ownerId: "task.source", name: "Source computation", createdAt: 1, updatedAt: 1,
  nodes: [
    { id: "read", definitionId: "test.read", metadata: { bootstrapSymbolicKey: "s1" } },
    { id: "consume", definitionId: "test.consume", parameterValues: { text: { $state: { path: "$node.s1.value" } } } }
  ],
  edges: [{ id: "next", sourceNodeId: "read", sourcePortId: "success", targetNodeId: "consume", targetPortId: "in" }]
};

describe("verified source data in actual graph execution", () => {
  it("keeps actual captured typed read rows immutable and hashes their fixed input only once", async () => {
    const fixture = captureFixture(Array.from({ length: 10002 }, (_, value) => JSON.stringify({ value })));
    const effect = { type: "policy.output.dispatch", payload: { metadata: { datasetCaptureRequired: true }, recordOutput: { datasetId: "answer", recordsPath: "records", writeMode: "replace", schema: { schemaVersion: "0.1", fields: [{ id: "value", label: "Value", valueType: "number" }] } } } };
    const bound = await bindAutomationStudioDatasetCaptureSource({ effect, dispatched: { status: "success", outputs: { result: { recordsCapture: fixture.ref, datasetCaptures: [fixture.receipt] } } }, reader: fixture.reader });
    const captured = captureAutomationStudioRecordBatch({ effect, dispatched: bound.result, nodeId: "read", attemptId: "read.1", sourceData: bound.data!, source: bound.source! });
    const rows = captured.batch!.rows;
    expect(rows).toHaveLength(10002);
    expect(Object.isFrozen(rows)).toBe(true);
    expect(rows.every(Object.isFrozen)).toBe(true);
    expect(() => { rows[0]!.value = -1; }).toThrow();
    expect(bound.data!.records[0]?.value).toBe(0);
    const each = { id: "each", definitionId: "builtin.control.for-each" };
    const graph = { ...flow, nodes: [each], edges: [] };
    const state = automationStudioRunState();
    state.loops.set(each.id, { items: rows, index: 1 });
    const descriptors = vi.spyOn(Object, "getOwnPropertyDescriptors");
    try {
      const first = automationStudioRuntimeRepeatCheckpoint(graph, [each], { items: rows }, {}, state);
      state.loops.set(each.id, { items: rows, index: 2 });
      const second = automationStudioRuntimeRepeatCheckpoint(graph, [each], { items: rows }, {}, state);
      expect(first.kind).toBe("known");
      expect(second.kind).toBe("known");
      expect(second).not.toEqual(first);
      expect(descriptors.mock.calls.filter(args => args[0] === rows)).toHaveLength(1);
    } finally { descriptors.mockRestore(); }
  });
  it.each([false, true])("uses exact scalar provenance while independent sensitive bindings retain precedence (%s)", async sensitive => {
    const fixture = captureFixture(['{"value":"ready"}']);
    const consumer = { ...flow.nodes[1]!, parameterValues: { text: { $state: { path: "$node.s1.value" } }, ...(sensitive ? { secret: { $state: { path: "sensitive" } } } : {}) } };
    const trace = await runAutomationStudioGraph({ ...flow, nodes: [flow.nodes[0]!, consumer] }, {
      datasetCaptureReader: fixture.reader,
      inputs: sensitive ? { sensitive: "ready" } : {},
      nativeNodeExecutor: async ({ node }) => ({ result: { status: "success", route: "success", effects: [{ type: "policy.output.dispatch", payload: { outputId: node.id, parameters: node.parameterValues ?? {}, metadata: { datasetCaptureRequired: node.id === "read" } } }] }, declaredOutputs: node.id === "read" ? [...routes, { id: "value", label: "Value", valueType: "string", role: "data", resultPath: "records.0.value" }] : routes }),
      effectDispatcher: effect => (effect.payload as JsonObject).outputId === "read" ? { status: "success", route: "success", outputs: { result: { recordsCapture: fixture.ref, datasetCaptures: [fixture.receipt] } } } : { status: "success", route: "success", outputs: { ordinaryEqual: "ready", ordinaryOther: "available" } }
    });
    expect(trace.status).toBe("succeeded");
    expect(trace.attempts[0]?.outputs.value).toHaveProperty("$source");
    expect(trace.attempts[1]?.outputs.ordinaryEqual).toBe(sensitive ? "[withheld]" : "ready");
    expect(trace.attempts[1]?.outputs.ordinaryOther).toBe("available");
    expect(trace.attempts[1]?.effects[0]?.payload).toMatchObject({ parameters: { text: { $source: { recordsCapture: fixture.ref } } } });
  });
  it("computes with a complete large scalar and saves markers at its exact aliases", async () => {
    const full = "PRIVATE_COMPLETE_SCALAR".repeat(5000);
    const fixture = captureFixture([JSON.stringify({ value: full, control: "ready" })]);
    const calls: JsonObject[] = [];
    const trace = await runAutomationStudioGraph(flow, {
      datasetCaptureReader: fixture.reader,
      nativeNodeExecutor: async ({ node }) => ({
        result: { status: "success", route: "success", effects: [{ type: "policy.output.dispatch", payload: { outputId: node.definitionId, parameters: node.parameterValues ?? {}, metadata: { datasetCaptureRequired: node.id === "read" } } }] },
        declaredOutputs: node.id === "read" ? [...routes, { id: "value", label: "Value", role: "data", valueType: "string", resultPath: "records.0.value" }] : routes
      }),
      effectDispatcher: effect => {
        calls.push(effect.payload as JsonObject);
        return calls.length === 1
          ? { status: "success", route: "success", outputs: { result: { recordsCapture: fixture.ref, datasetCaptures: [fixture.receipt], preview: { sampledCount: 0, totalCount: 1, omittedCount: 1 } } } }
          : { status: "success", route: "success", outputs: { ordinary: "ready", length: ((effect.payload as JsonObject).parameters as JsonObject).text!.toString().length } };
      }
    });
    expect(trace.status).toBe("succeeded");
    expect((calls[1]!.parameters as JsonObject).text).toBe(full);
    expect(trace.attempts[0]?.outputs.value).toMatchObject({ $source: { recordsCapture: fixture.ref, path: "records.0.value" } });
    expect(trace.attempts[1]?.effects[0]?.payload).toMatchObject({ parameters: { text: { $source: { recordsCapture: fixture.ref } } } });
    expect(trace.attempts[1]?.outputs.ordinary).toBe("ready");
    expect(trace.attempts[1]?.outputs.length).toBe(full.length);
    expect(JSON.stringify(trace)).not.toContain("PRIVATE_COMPLETE_SCALAR");
  });

  it("captures all 10002 rows before deliberate read selection, without applying the answer limit to loop aliases", async () => {
    const fixture = captureFixture(Array.from({ length: 10002 }, (_, value) => JSON.stringify({ value })));
    const batches: AutomationStudioRecordBatch[] = [];
    let privateRows: JsonValue | undefined;
    const trace = await runAutomationStudioGraph({ ...flow, nodes: [flow.nodes[0]!], edges: [] }, {
      datasetCaptureReader: fixture.reader,
      nativeNodeExecutor: async () => ({ result: { status: "success", route: "success", effects: [{ type: "policy.output.dispatch", payload: {
        outputId: "test.read", metadata: { datasetCaptureRequired: true }, recordSelection: { limit: 2, sort: [{ field: "value", order: "desc" }] },
        recordOutput: { datasetId: "answer", recordsPath: "result.extracted", maxRecords: 1, schema: { schemaVersion: "0.1", fields: [{ id: "value", label: "Value", valueType: "number" }] }, process: { limit: 1 }, writeMode: "replace" }
      } }] }, declaredOutputs: routes }),
      effectDispatcher: () => ({ status: "success", route: "success", outputs: { result: { recordsCapture: fixture.ref, datasetCaptures: [fixture.receipt] } } }),
      onRecordBatch: batch => {
        batches.push(batch);
        return { runId: "run.source", datasetId: batch.datasetId, nodeIds: [batch.nodeId], schemaDigest: "sha256:fixture", recordCount: batch.rows.length, truncated: batch.truncated, invalidCount: batch.invalidCount, updatedAt: 1 };
      }
    }, executed => { privateRows = executed.attempts[0]?.outputs.records; });
    expect(trace.status).toBe("succeeded");
    expect(privateRows).toEqual([{ value: 10001 }, { value: 10000 }]);
    expect(batches[0]?.rows).toEqual(privateRows);
    expect(batches[0]?.process?.limit).toBe(1);
    expect(batches[0]?.source).toMatchObject({ recordsCapture: fixture.ref, sourceState: "complete", selection: { limit: 2 } });
    expect(batches[0]?.source?.datasetCaptures[0]?.recordCount).toBe(10002);
    expect(JSON.stringify(trace)).not.toContain('"value":10001');
  });

  it("does not hydrate a valid other-command receipt hidden under a nested client result", async () => {
    const fixture = captureFixture(['{"value":"OTHER_COMMAND_SOURCE"}']);
    let reads = 0;
    const trace = await runAutomationStudioGraph({ ...flow, nodes: [flow.nodes[0]!], edges: [] }, {
      datasetCaptureReader: { ...fixture.reader, getReceipt: async id => {
        reads += 1;
        return await fixture.reader.getReceipt(id);
      } },
      nativeNodeExecutor: async () => ({ result: { status: "success", effects: [{ type: "policy.output.dispatch", payload: { outputId: "test.read", metadata: { datasetCaptureRequired: true } } }] }, declaredOutputs: routes }),
      effectDispatcher: () => ({ status: "success", route: "success", outputs: { result: { result: { recordsCapture: fixture.ref, datasetCaptures: [fixture.receipt] } } } })
    });
    expect(trace.status).toBe("failed");
    expect(trace.attempts[0]?.failure?.code).toBe("capture.receipt_missing");
    expect(reads).toBe(0);
    expect(JSON.stringify(trace)).not.toContain("OTHER_COMMAND_SOURCE");
  });

  it("uses sealed legacy selection and refuses disagreement with a native marker", async () => {
    const fixture = captureFixture(['{"value":1}', '{"value":2}']);
    const data = await readAutomationStudioDatasetCaptureRecords({ reader: fixture.reader, recordsCapture: fixture.ref, datasetCaptures: [fixture.receipt] });
    const run = (limit?: number) => runAutomationStudioGraph({ ...flow, nodes: [{ id: "read", definitionId: "builtin.policy.action", parameterValues: { outputId: "test.read", parameters: {} } }], edges: [] }, {
      effectDispatcher: effect => {
        if (limit !== undefined) (effect.payload as JsonObject).recordSelection = { limit };
        const payload = automationStudioDatasetCaptureData.attach({ recordsCapture: fixture.ref, datasetCaptures: [fixture.receipt] }, { ...data, selection: { limit: 1 } }, { records: [data.records[0]!] });
        return { status: "success", route: "success", outputs: { result: payload } };
      }
    });
    let privateRows: JsonValue | undefined;
    const saved = await runAutomationStudioGraph({ ...flow, nodes: [{ id: "read", definitionId: "builtin.policy.action", parameterValues: { outputId: "test.read", parameters: {} } }], edges: [] }, {
      effectDispatcher: () => ({ status: "success", route: "success", outputs: { result: automationStudioDatasetCaptureData.attach({ recordsCapture: fixture.ref, datasetCaptures: [fixture.receipt] }, { ...data, selection: { limit: 1 } }, { records: [data.records[0]!] }) } })
    }, executed => { privateRows = executed.attempts[0]?.outputs.records; });
    expect(saved.status).toBe("succeeded");
    expect(privateRows).toEqual([{ value: 1 }]);
    expect((await run(2)).attempts[0]?.failure?.code).toBe("capture.selection_conflict");
  });
});
