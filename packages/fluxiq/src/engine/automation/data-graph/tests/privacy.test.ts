import { inspect } from "node:util";
import { expect, it } from "vitest";
import type { JsonObject } from "../../../../core/index.ts";
import { automationStudioDatasetCaptureData } from "../../records/source/index.ts";
import { runAutomationStudioResultDataGraph, createResultDataGraphSource, automationStudioResultDataGraphData } from "../index.ts";
import { binding, declaration, sealedRead, expressionGraph } from "./index.ts";

it("withholds primitive derived aliases at exact trace paths while retaining unrelated equal control literals", async () => {
  const read = await sealedRead([{ value: "ordinary_equal", hidden: "PRIVATE_TRACE_SENTINEL" }]);
  const value = expressionGraph({ field: "records.0.value" });
  value.graph.nodes[0]!.parameterValues = { emitTimestamp: false, label: "ordinary_equal" };
  const result = await runAutomationStudioResultDataGraph({ value, revision: 1, runId: "privacy", resolveSource: async () => createResultDataGraphSource({ binding, occurrences: [{ occurrenceId: "read", read }] }) });
  expect(result.status).toBe("succeeded");
  const output = automationStudioResultDataGraphData.of(result)?.output;
  expect(output?.kind === "value" && output.value).toBe("ordinary_equal");
  expect(result.trace?.attempts.find(attempt => attempt.nodeId === "computed")?.outputs.value).toHaveProperty("$dataGraph");
  expect(result.trace?.attempts.find(attempt => attempt.nodeId === "start")?.outputs.label).toBe("ordinary_equal");
  expect(JSON.stringify(result)).not.toContain("PRIVATE_TRACE_SENTINEL");
  expect(inspect(result, { showHidden: true, depth: null })).not.toContain("PRIVATE_TRACE_SENTINEL");
});

it("preserves source receipts on operation/derived-value failure without leaking processor text or executed output", async () => {
  const read = await sealedRead([{ text: "PRIVATE_FAILURE_SENTINEL", amount: 1e308 }, { text: "PRIVATE_FAILURE_SENTINEL", amount: 1e308 }]);
  const steps: JsonObject[] = [
    { id: "bad", kind: "expand", from: { field: "text" }, as: "item" },
    { id: "bad", kind: "transform", expression: { field: "text" } },
    { id: "bad", kind: "aggregate", groupBy: ["text"], measures: [{ name: "overflow", op: "sum", field: "amount" }] }
  ];
  for (const step of steps) {
    const result = await runAutomationStudioResultDataGraph({ value: declaration([step]), revision: 1, runId: "failure", resolveSource: async () => createResultDataGraphSource({ binding, occurrences: [{ occurrenceId: "read", read }] }) });
    expect(result.status).toBe("failed");
    expect(result.source?.datasetCaptures[0]?.recordCount).toBe(2);
    expect(result.source?.sourceState).toBe("complete");
    expect(automationStudioResultDataGraphData.of(result)).toBeUndefined();
    expect(JSON.stringify(result)).not.toContain("PRIVATE_FAILURE_SENTINEL");
    expect(inspect(result, { showHidden: true, depth: null })).not.toContain("PRIVATE_FAILURE_SENTINEL");
    expect(result.trace?.attempts.find(attempt => attempt.nodeId === "bad")?.outputs).toEqual({});
    expect(result.trace?.attempts.find(attempt => attempt.nodeId === "bad")?.message).toMatch(/^(?:pipeline|data_graph)\.[a-z_]+$/u);
  }
});

it("never serializes raw/private tokens or internal selection symbols and invalid inheritance clears prior authority", async () => {
  const read = await sealedRead([{ value: "PRIVATE_OUTPUT_SENTINEL" }]);
  const result = await runAutomationStudioResultDataGraph({ value: declaration(), revision: 1, runId: "output", resolveSource: async () => createResultDataGraphSource({ binding, occurrences: [{ occurrenceId: "read", read }] }) });
  expect(result.status).toBe("succeeded");
  const data = automationStudioResultDataGraphData.of(result)!;
  expect(automationStudioResultDataGraphData.of({ ...result })).toBe(data);
  expect(automationStudioResultDataGraphData.of(JSON.parse(JSON.stringify(result)))).toBeUndefined();
  expect(automationStudioResultDataGraphData.of(structuredClone(result))).toBeUndefined();
  const wrapper = automationStudioResultDataGraphData.inherit(result, {});
  expect(automationStudioDatasetCaptureData.stageOf(wrapper)).toBe("processed");
  automationStudioResultDataGraphData.inherit(JSON.parse(JSON.stringify(result)), wrapper);
  expect(automationStudioResultDataGraphData.of(wrapper)).toBeUndefined();
  expect(automationStudioDatasetCaptureData.stageOf(wrapper)).toBeUndefined();
  expect(JSON.stringify(result)).not.toContain("PRIVATE_OUTPUT_SENTINEL");
  expect(inspect(result, { showHidden: true, depth: null })).not.toContain("PRIVATE_OUTPUT_SENTINEL");
  if (data.output.kind === "records") {
    const record = data.output.records[0]!.data;
    expect(Object.getOwnPropertySymbols(record)).toEqual([]);
    expect(() => { record.value = "changed"; }).toThrow();
  }
  expect(automationStudioDatasetCaptureData.of(read)?.records[0]?.value).toBe("PRIVATE_OUTPUT_SENTINEL");
});

it("keeps explicitly excluded source fields out of actual computed output even without a row selection", async () => {
  const schema = { schemaVersion: "0.1" as const, fields: [{ id: "secret", label: "Secret", valueType: "string" as const, handling: "exclude" as const }, { id: "ordinary", label: "Ordinary", valueType: "string" as const }] };
  for (const selection of [undefined, {}]) {
    const read = await sealedRead([{ secret: "PRIVATE_EQUAL_SOURCE", ordinary: "PRIVATE_EQUAL_SOURCE", extra: true }], "capture.explicit_handling", selection);
    const value = expressionGraph({ object: { excluded: { field: "records.0.secret" }, allowed: { field: "records.0.ordinary" }, extra: { field: "records.0.extra" } } });
    const result = await runAutomationStudioResultDataGraph({ value, revision: 1, runId: "handling", resolveSource: async () => createResultDataGraphSource({ binding, occurrences: [{ occurrenceId: "read", read, schema }] }) });
    expect(result.status).toBe("succeeded");
    const output = automationStudioResultDataGraphData.of(result)?.output;
    expect(output?.kind === "value" && output.value).toEqual({ excluded: null, allowed: "PRIVATE_EQUAL_SOURCE", extra: true });
    expect(automationStudioDatasetCaptureData.of(read)?.records[0]?.secret).toBe("PRIVATE_EQUAL_SOURCE");
    expect(JSON.stringify(result)).not.toContain("PRIVATE_EQUAL_SOURCE");
  }
});
