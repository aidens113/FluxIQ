import { expect, it } from "vitest";
import type { JsonValue } from "../../../../core/index.ts";
import { runAutomationStudioGraph } from "../../graph-run.ts";
import { automationStudioDatasetCaptureData } from "../../records/source/index.ts";
import { runAutomationStudioResultDataGraph, createResultDataGraphSource, automationStudioResultDataGraphData } from "../index.ts";
import { binding, declaration, node, edge, sealedRead } from "./support.ts";

it("uses actual separate control/data ports for a multi-source join and publishes only private processed output", async () => {
  const left = await sealedRead([{ id: "one", text: "PRIVATE_JOIN_VALUE" }, { id: "two" }], "capture.left");
  const right = await sealedRead([{ id: "one", tag: "x" }, { id: "one", tag: "y" }], "capture.right");
  const value = declaration([{ id: "join", kind: "join", with: { step: "right" }, on: [{ left: "id", right: "id" }], how: "left" }]);
  value.graph.nodes.splice(2, 0, node("right", "builtin.data.result-source", { source: "second" }));
  value.graph.edges = value.graph.edges.filter(item => item.id !== "control1");
  value.graph.edges.push(edge("to_right", "source", "success", "right", "in"), edge("to_join", "right", "success", "join", "in"), edge("right_data", "right", "records", "join", "right"));
  value.sources.second = { stepKey: "s2", outputId: "records" };
  const result = await runAutomationStudioResultDataGraph({ value, revision: 1, runId: "run", resolveSource: async requested => createResultDataGraphSource({ binding: requested, occurrences: [{ occurrenceId: requested.stepKey, read: requested.stepKey === "s1" ? left : right }] }) });
  expect(result.status).toBe("succeeded");
  if (result.status !== "succeeded") throw new Error("Join failed: " + result.issues.map(issue => issue.code).join(","));
  expect(result.output).toMatchObject({ recordCount: 3 });
  const data = automationStudioResultDataGraphData.of(result)!;
  expect(data.output.kind).toBe("records");
  if (data.output.kind !== "records") throw new Error("records expected");
  expect(data.output.records.map(record => record.data)).toEqual([{ id: "one", tag: "x", text: "PRIVATE_JOIN_VALUE" }, { id: "one", tag: "y", text: "PRIVATE_JOIN_VALUE" }, { id: "two" }]);
  expect(JSON.stringify(result)).not.toContain("PRIVATE_JOIN_VALUE");
  expect(result.trace?.attempts.find(attempt => attempt.nodeId === "join")?.outputs.records).toHaveProperty("$dataGraph");
  expect(automationStudioDatasetCaptureData.stageOf(result)).toBe("processed");
  expect(automationStudioResultDataGraphData.of({ ...result })).toBe(data);
  expect(automationStudioResultDataGraphData.of(structuredClone(result))).toBeUndefined();
  expect(automationStudioDatasetCaptureData.stageOf(JSON.parse(JSON.stringify(result)))).toBeUndefined();
});

it("retains every complete source row and reaches a late-only match with a large deep value", async () => {
  let deep: JsonValue = { text: "PRIVATE_LARGE_VALUE".repeat(5000) };
  for (let index = 0; index < 12000; index += 1) deep = { next: deep };
  const rows = Array.from({ length: 10002 }, (_, index) => ({ id: index, late: index === 10001, ...(index === 10001 ? { deep } : {}) }));
  const read = await sealedRead(rows);
  const value = declaration([{ id: "late", kind: "filter", where: { field: "late" } }]);
  const capability = createResultDataGraphSource({ binding, occurrences: [{ occurrenceId: "actual.read", read }] });
  const result = await runAutomationStudioResultDataGraph({ value, revision: 1, runId: "run", resolveSource: async () => capability });
  expect(result.status).toBe("succeeded");
  expect(result.sources.read).toMatchObject({ occurrenceCount: 1, originalRecordCount: 10002, selectedRecordCount: 10002 });
  const output = automationStudioResultDataGraphData.of(result)!.output;
  if (output.kind !== "records") throw new Error("records expected");
  expect(output.records).toHaveLength(1);
  expect(output.records[0]?.data.id).toBe(10001);
  expect(output.records[0]?.data.deep).toBe(automationStudioDatasetCaptureData.of(read)?.records[10001]?.deep);
  expect(JSON.stringify(result)).not.toContain("PRIVATE_LARGE_VALUE");
  expect(() => { output.records[0]!.data.id = -1; }).toThrow();
  expect(automationStudioDatasetCaptureData.of(read)?.records[10001]?.id).toBe(10001);
});

it("aggregates actual repeated executions of one read step/output before a later pure graph runs", async () => {
  const first = await sealedRead(Array.from({ length: 10002 }, (_, id) => ({ id, late: false })), "capture.page_one");
  const second = await sealedRead(Array.from({ length: 10002 }, (_, id) => ({ id, late: id === 10001 })), "capture.page_two");
  const action = { flowId: "actions", nodes: [node("list", "test.list"), node("each", "builtin.control.for-each"), node("read", "test.read"), node("end", "builtin.control.end")], edges: [edge("list_control", "list", "success", "each", "in"), edge("items", "list", "items", "each", "items"), edge("body", "each", "body", "read", "in"), edge("back", "read", "success", "each", "in"), edge("done", "each", "done", "end", "in")] };
  let reads = 0;
  let executed: Parameters<NonNullable<Parameters<typeof runAutomationStudioGraph>[2]>>[0] | undefined;
  const saved = await runAutomationStudioGraph(action, {
    nativeNodeExecutor: async ({ node: current }) => current.id === "list" ? { result: { status: "success", route: "success", outputs: { items: [1, 2] } } } : { result: { status: "success", route: "success", effects: [{ type: "policy.output.dispatch", payload: { metadata: { datasetCaptureRequired: true } } }] } },
    effectDispatcher: () => ({ status: "success", route: "success", outputs: { result: reads++ ? second : first } })
  }, trace => { executed = trace; });
  expect(saved.status).toBe("succeeded");
  const occurrences = executed!.attempts.filter(attempt => attempt.nodeId === "read").map(attempt => ({ occurrenceId: attempt.attemptId, read: attempt.outputs.result as object }));
  expect(occurrences).toHaveLength(2);
  const capability = createResultDataGraphSource({ binding, occurrences });
  const result = await runAutomationStudioResultDataGraph({ value: declaration([{ id: "late", kind: "filter", where: { field: "late" } }]), revision: 1, runId: "derived", resolveSource: async () => capability });
  expect(result.status).toBe("succeeded");
  expect(result.sources.read).toMatchObject({ occurrenceCount: 2, originalRecordCount: 20004, selectedRecordCount: 20004 });
  expect(result.source?.datasetCaptures.map(receipt => receipt.captureId)).toEqual(["capture.page_one", "capture.page_two"]);
  const output = automationStudioResultDataGraphData.of(result)!.output;
  if (output.kind !== "records") throw new Error("records expected");
  expect(output.records).toHaveLength(1);
  expect(output.records[0]?.data.id).toBe(10001);
});

it("computes over every safe selected source field even when comparator schema does not declare that field", async () => {
  let deep: JsonValue = { text: "PRIVATE_SELECTED_COMPLETE".repeat(5000) };
  for (let index = 0; index < 12000; index += 1) deep = { next: deep };
  const read = await sealedRead(Array.from({ length: 10002 }, (_, score) => ({ score, late: score === 10001, ...(score === 10001 ? { deep } : {}) })), "capture.selected", { sort: [{ field: "score", order: "desc" }], limit: 1 });
  const schema = { schemaVersion: "0.1" as const, fields: [{ id: "score", label: "Score", valueType: "number" as const }] };
  const result = await runAutomationStudioResultDataGraph({ value: declaration([{ id: "late", kind: "filter", where: { field: "late" } }]), revision: 1, runId: "selected", resolveSource: async () => createResultDataGraphSource({ binding, occurrences: [{ occurrenceId: "read", read, schema }] }) });
  expect(result.status).toBe("succeeded");
  expect(result.sources.read).toMatchObject({ originalRecordCount: 10002, selectedRecordCount: 1 });
  const output = automationStudioResultDataGraphData.of(result)?.output;
  if (output?.kind !== "records") throw new Error("Expected selected private records");
  expect(output.records).toHaveLength(1);
  expect(output.records[0]?.data.score).toBe(10001);
  expect(output.records[0]?.data.deep).toBe(automationStudioDatasetCaptureData.of(read)?.records[10001]?.deep);
  expect(output.records[0]?.lineage[1]?.source).toEqual({ kind: "derived", from: ["/10001"] });
  expect(Object.getOwnPropertySymbols(output.records[0]!.data)).toEqual([]);
  expect(JSON.stringify(result)).not.toContain("PRIVATE_SELECTED_COMPLETE");
});
