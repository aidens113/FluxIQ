import { inspect } from "node:util";
import { expect, it, vi } from "vitest";
import type { AutomationNodePort } from "../../../../components/automation/index.ts";
import { ClientGatewayCommandContext } from "../../../../client-gateway/service/command-ledger/index.ts";
import { runAutomationStudioGraph } from "../../graph-run.ts";
import type { AutomationStudioGraphExecutionOptions } from "../../contracts.ts";
import { automationStudioDatasetCaptureData, automationStudioDatasetCaptureProvenance as provenance } from "../../records/source/index.ts";
import { captureFixture } from "../../records/source/tests/fixtures.ts";
import { sealedRead } from "../../data-graph/tests/index.ts";
import type { AutomationStudioSourceCapturedEvent } from "../index.ts";

const effect = { type: "policy.output.dispatch", payload: { outputId: "test.read", metadata: { datasetCaptureRequired: true } } };
const ports: AutomationNodePort[] = [
  { id: "itemsAlias", label: "Items", valueType: "array", role: "data", resultPath: "records" },
  { id: "scalarAlias", label: "Scalar", valueType: "any", role: "data", resultPath: "records.0.value" },
  { id: "statusAlias", label: "Status", valueType: "string", role: "data", resultPath: "status" }
];

it("emits both actual dispatches with declared aliases and empty inherited carriers before a later result overwrites them", async () => {
  const reads = [await sealedRead([{ value: "PRIVATE_FIRST" }], "capture.first"), await sealedRead([{ value: "PRIVATE_SECOND" }], "capture.second")];
  const events: AutomationStudioSourceCapturedEvent[] = [];
  let dispatches = 0;
  const trace = await runAutomationStudioGraph({ flowId: "captures", nodes: [{ id: "read", definitionId: "test.read" }], edges: [] }, {
    callFlowAttemptPath: ["parent.attempt.2", "nested/attempt.1"],
    nativeNodeExecutor: async () => ({ declaredOutputs: ports, result: { status: "success", route: "success", effects: [effect, effect, { type: "test.ordinary" }] } }),
    effectDispatcher: () => {
      const read = reads[dispatches++];
      return read ? { status: "success", outputs: { result: read } } : { status: "success", outputs: { ordinary: true } };
    },
    sourceCaptured: event => { events.push(event); }
  });
  expect(trace.status).toBe("succeeded");
  expect(dispatches).toBe(3);
  expect(events.map(event => [event.nodeId, event.attemptId, event.effectOrdinal, event.callFlowAttemptPath])).toEqual([
    ["read", "read.attempt.1", 0, ["parent.attempt.2", "nested/attempt.1"]],
    ["read", "read.attempt.1", 1, ["parent.attempt.2", "nested/attempt.1"]]
  ]);
  expect(events.map(event => automationStudioDatasetCaptureData.of(event.read)?.records[0]?.value)).toEqual(["PRIVATE_FIRST", "PRIVATE_SECOND"]);
  for (const event of events) {
    expect(event.outputs).toEqual([
      { outputId: "itemsAlias", resultPath: "records", sourcePath: "/records", state: "bound" },
      { outputId: "scalarAlias", resultPath: "records.0.value", sourcePath: "/records/0/value", state: "bound" },
      { outputId: "statusAlias", resultPath: "status", state: "unavailable" }
    ]);
    expect(Object.keys(event.read)).toEqual([]);
    expect(JSON.stringify(event.read)).toBe("{}");
    expect(inspect(event.read, { showHidden: true, depth: 5 })).not.toContain("PRIVATE_");
    expect(automationStudioDatasetCaptureData.of(structuredClone(event.read))).toBeUndefined();
    expect(Object.isFrozen(event)).toBe(true);
  }
  expect(JSON.stringify({ events, trace })).not.toContain("PRIVATE_");
});

it("preserves exact escaped source paths without guessing dotted field names", async () => {
  const read = await sealedRead([{ "a.b": { "x/y~z": "PRIVATE_POINTER" } }]);
  const data = automationStudioDatasetCaptureData.of(read)!;
  provenance.register(data);
  const origin = provenance.path({ records: data.records }, "records", ["0", "a.b", "x/y~z"]);
  expect(origin && provenance.pointer(origin)).toBe("/records/0/a.b/x~1y~0z");
});

it("clears old scalar provenance when a later dispatch explicitly overwrites the alias with an unrelated equal value", async () => {
  const read = await sealedRead([{ value: "equal_scalar", secret: "PRIVATE_OLD_SOURCE" }]);
  let dispatches = 0;
  const trace = await runAutomationStudioGraph({ flowId: "overwrite", nodes: [{ id: "read", definitionId: "test.read" }], edges: [] }, {
    nativeNodeExecutor: async () => ({ declaredOutputs: ports, result: { status: "success", effects: [effect, { type: "test.ordinary" }] } }),
    effectDispatcher: () => dispatches++ === 0 ? { status: "success", outputs: { result: read } } : { status: "success", outputs: { scalarAlias: "equal_scalar" } }
  });
  expect(trace.status).toBe("succeeded");
  expect(trace.attempts[0]?.outputs.scalarAlias).toBe("equal_scalar");
  expect(trace.values.scalarAlias).toBe("equal_scalar");
  expect(trace.values["read.scalarAlias"]).toBe("equal_scalar");
  expect(JSON.stringify(trace)).not.toContain("PRIVATE_OLD_SOURCE");
});

it("binds reordered selected aliases separately from full originals using only the actual validated schema", async () => {
  const read = await sealedRead([{ value: 1 }, { value: 3 }, { value: 2 }]);
  const events: AutomationStudioSourceCapturedEvent[] = [];
  const schema = { schemaVersion: "0.1", fields: [{ id: "value", label: "Value", valueType: "number" }] };
  const trace = await runAutomationStudioGraph({ flowId: "selected_capture", nodes: [{ id: "read", definitionId: "test.read" }], edges: [] }, {
    nativeNodeExecutor: async () => ({ declaredOutputs: ports, result: { status: "success", effects: [{ ...effect, payload: { ...effect.payload, recordSelection: { limit: 1, sort: [{ field: "value", order: "desc" }] }, recordOutput: { datasetId: "answer", recordsPath: "result.extracted", schema, writeMode: "append" } } }] } }),
    effectDispatcher: () => ({ status: "success", outputs: { result: read } }),
    sourceCaptured: event => { events.push(event); }
  });
  expect(trace.status).toBe("succeeded");
  expect(events).toHaveLength(1);
  expect(events[0]?.schema).toMatchObject(schema);
  expect(events[0]?.outputs[1]).toEqual({ outputId: "scalarAlias", resultPath: "records.0.value", sourcePath: "/records/0/value", state: "bound" });
  const data = automationStudioDatasetCaptureData.of(events[0]?.read)!;
  expect(data.records.map(row => row.value)).toEqual([1, 3, 2]);
  expect(data.selection).toMatchObject({ limit: 1, sort: [{ field: "value", order: "desc" }] });
  expect(Object.keys(events[0]!.read)).toEqual([]);
});

it("binds scalar null/zero/false through declared paths while refusing equal unrelated values and unspellable literal keys", async () => {
  for (const value of [null, 0, false]) {
    const read = await sealedRead([{ value, "a.b": { "x/y~z": "PRIVATE_LITERAL" } }], "capture." + String(value));
    Object.assign(read, { status: value });
    const events: AutomationStudioSourceCapturedEvent[] = [];
    const trace = await runAutomationStudioGraph({ flowId: "literal_capture", nodes: [{ id: "read", definitionId: "test.read" }], edges: [] }, {
      nativeNodeExecutor: async () => ({ declaredOutputs: [...ports, { id: "literal", label: "Literal", valueType: "any", role: "data", resultPath: "records.0.a.b" }], result: { status: "success", effects: [effect] } }),
      effectDispatcher: () => ({ status: "success", outputs: { result: read } }),
      sourceCaptured: event => { events.push(event); }
    });
    expect(trace.status).toBe("succeeded");
    expect(events[0]?.outputs[1]).toMatchObject({ outputId: "scalarAlias", state: "bound", sourcePath: "/records/0/value" });
    expect(events[0]?.outputs.slice(2).map(output => output.state)).toEqual(["unavailable", "unavailable"]);
    expect(automationStudioDatasetCaptureData.of(events[0]?.read)?.records[0]?.value).toBe(value);
    expect(JSON.stringify({ events, trace })).not.toContain("PRIVATE_LITERAL");
  }
});

it("emits failed source-only capture lineage with unavailable aliases and no private read authority", async () => {
  const fixture = captureFixture(["not valid source JSON"]);
  const events: AutomationStudioSourceCapturedEvent[] = [];
  let dispatches = 0;
  const trace = await runAutomationStudioGraph({ flowId: "capture_failure", nodes: [{ id: "read", definitionId: "test.read" }], edges: [] }, {
    datasetCaptureReader: fixture.reader,
    nativeNodeExecutor: async () => ({ declaredOutputs: ports, result: { status: "success", route: "success", effects: [effect, effect] } }),
    effectDispatcher: () => {
      dispatches += 1;
      return { status: "success", outputs: { result: { recordsCapture: fixture.ref, datasetCaptures: [fixture.receipt] } } };
    },
    sourceCaptured: event => { events.push(event); }
  });
  expect(trace.status).toBe("failed");
  expect(dispatches).toBe(1);
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({ status: "failed", source: { sourceState: "failed", datasetCaptures: [fixture.receipt] } });
  expect(events[0]?.outputs.every(port => port.state === "unavailable" && port.sourcePath === undefined)).toBe(true);
  expect(automationStudioDatasetCaptureData.of(events[0]?.read)).toBeUndefined();
  expect(JSON.stringify({ events, trace })).not.toContain("not valid source JSON");
});

it("reports a required dispatch with no answer instead of silently losing the capture", async () => {
  const events: AutomationStudioSourceCapturedEvent[] = [];
  const trace = await runAutomationStudioGraph({ flowId: "missing_capture", nodes: [{ id: "read", definitionId: "test.read" }], edges: [] }, {
    nativeNodeExecutor: async () => ({ declaredOutputs: ports, result: { status: "success", effects: [effect] } }),
    effectDispatcher: () => undefined,
    sourceCaptured: event => { events.push(event); }
  });
  expect(trace.status).toBe("failed");
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({ status: "failed", source: { sourceState: "failed" }, effectOrdinal: 0 });
});

it("consumes a receipted required command before collector failure and never repeats or advances the act", async () => {
  const read = await sealedRead([{ value: "PRIVATE_RECEIPTED" }]);
  const consume = vi.fn(async () => undefined);
  const dispatch = vi.fn(() => ({ status: "success" as const, outputs: { result: read } }));
  const stopped = vi.fn(async () => undefined);
  const options: AutomationStudioGraphExecutionOptions = {
    commandRun: {
      signal: new AbortController().signal, acceptsComposite: () => false, own: start => start(), checkpoint: async () => undefined,
      context: async (_consumer, ordinal) => ({ capability: {}, context: ClientGatewayCommandContext.issue({ projectId: "project", runId: "run", flowId: "commands", invocationId: "invocation", attemptId: "read.attempt.1", effectOrdinal: ordinal }) }),
      consume, stop: stopped, receipted: () => true, withdraw: () => false
    },
    resolveActionEffect: () => ({ effectClass: "observe", permissionConsequences: [] }),
    effectDispatcher: dispatch,
    sourceCaptured: event => {
      expect(consume).toHaveBeenCalledOnce();
      expect(event.source.datasetCaptures[0]?.captureId).toBe("capture.one");
      throw new Error("PRIVATE_CALLBACK_ERROR");
    }
  };
  const nodes = ["read", "later"].map(id => ({ id, definitionId: "builtin.policy.action", parameterValues: { outputId: "test.read" } }));
  const trace = await runAutomationStudioGraph({ flowId: "commands", nodes, edges: [{ id: "next", sourceNodeId: "read", sourcePortId: "success", targetNodeId: "later", targetPortId: "in" }] }, options);
  expect(trace.status).toBe("failed");
  expect(trace.attempts[0]?.failure).toMatchObject({ code: "source_capture.collection_failed", retryable: false });
  expect(trace.attempts[0]?.outputs.sourceCaptureCollection).toEqual({ status: "failed", code: "source_capture.collection_failed" });
  expect(consume).toHaveBeenCalledOnce();
  expect(dispatch).toHaveBeenCalledOnce();
  expect(stopped).not.toHaveBeenCalledWith("executor.attempt_failed");
  expect(JSON.stringify(trace)).toContain("capture.one");
  expect(JSON.stringify(trace)).not.toContain("PRIVATE_");
});
