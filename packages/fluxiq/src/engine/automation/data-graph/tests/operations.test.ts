import { expect, it } from "vitest";
import type { JsonObject } from "../../../../core/index.ts";
import { runAutomationStudioResultDataGraph, createResultDataGraphSource, automationStudioResultDataGraphData, type ResultDataGraphRunResult } from "../index.ts";
import { binding, declaration, sealedRead, expressionGraph, branchGraph } from "./index.ts";

function recordsOf(result: ResultDataGraphRunResult) {
  expect(result.status).toBe("succeeded");
  const output = automationStudioResultDataGraphData.of(result)?.output;
  if (output?.kind !== "records") throw new Error("Expected private record output");
  return output.records.map(record => record.data);
}

it("executes select, derive, regex, filter, dedupe, sort, explicit limit and grouping through canonical nodes", async () => {
  const read = await sealedRead([{ group: "a", text: "Total 3", values: [2, 1, 2], private: "PRIVATE_CHAIN" }, { group: "b", text: "Total 7", values: [4], private: "PRIVATE_CHAIN" }, { group: "empty", text: "Total 0", values: [] }]);
  const value = declaration([
    { id: "select", kind: "json_select", path: [{ key: "values" }, { each: true }], as: "chosen", pointerAs: "origin" },
    { id: "derive", kind: "transform", expression: { object: { group: { field: "group" }, n: { field: "chosen" }, text: { field: "text" }, origin: { field: "origin" } } } },
    { id: "regex", kind: "regex", from: { field: "text" }, pattern: "Total (?<total>[0-9]+)", as: "matched" },
    { id: "filter", kind: "filter", where: { field: "matched.matched" } },
    { id: "unique", kind: "dedupe", key: ["group", "n"] },
    { id: "sort", kind: "sort", by: [{ field: "n", order: "desc" }] },
    { id: "limit", kind: "limit", count: 2 },
    { id: "derived", kind: "transform", expression: { object: { doubled: { op: "mul", args: [{ field: "n" }, { value: 2 }] }, amount: { op: "to_number", args: [{ field: "matched.matches.0.named.total" }] }, origin: { field: "origin" } } } },
    { id: "group", kind: "aggregate", groupBy: [], measures: [{ name: "count", op: "count" }, { name: "sum", op: "sum", field: "doubled" }, { name: "amounts", op: "collect", field: "amount" }, { name: "origins", op: "collect", field: "origin" }] }
  ]);
  const result = await runAutomationStudioResultDataGraph({ value, revision: 1, runId: "operations", referenceNow: 12345, resolveSource: async () => createResultDataGraphSource({ binding, occurrences: [{ occurrenceId: "read", read }] }) });
  expect(recordsOf(result)).toEqual([{ count: 2, sum: 12, amounts: [7, 3], origins: ["/values/0", "/values/0"] }]);
  expect(result.trace?.attempts.map(attempt => attempt.nodeId)).toEqual(value.graph.nodes.map(node => node.id));
  expect(JSON.stringify(result)).not.toContain("PRIVATE_CHAIN");
});

it("keeps primitive/null array members, explicit empty results and own prototype-named aliases", async () => {
  const read = await sealedRead([{ values: [1, null, { text: "PRIVATE_MEMBER" }, []] }]);
  const resolveSource = async () => createResultDataGraphSource({ binding, occurrences: [{ occurrenceId: "read", read }] });
  const expanded = await runAutomationStudioResultDataGraph({ value: declaration([{ id: "expand", kind: "expand", from: { field: "values" }, as: "__proto__", indexAs: "constructor" }]), revision: 1, runId: "expand", resolveSource });
  const rows = recordsOf(expanded);
  expect(rows.map(row => row["__proto__"])).toEqual([1, null, { text: "PRIVATE_MEMBER" }, []]);
  expect(rows.map(row => row["constructor"])).toEqual([0, 1, 2, 3]);
  expect(rows.every(row => Object.hasOwn(row, "__proto__") && Object.getPrototypeOf(row) === Object.prototype)).toBe(true);
  const emptySteps: JsonObject[] = [{ id: "empty", kind: "expand", from: { value: [] }, as: "item" }, { id: "empty", kind: "json_select", path: [{ key: "absent" }], as: "item" }];
  for (const step of emptySteps) {
    const result = await runAutomationStudioResultDataGraph({ value: declaration([step]), revision: 1, runId: "empty", resolveSource });
    expect(recordsOf(result)).toEqual([]);
    expect(result.status === "succeeded" && result.output.recordCount).toBe(0);
  }
  expect(JSON.stringify(expanded)).not.toContain("PRIVATE_MEMBER");
});

it("executes actual expression and Branch ports and distinguishes an empty output from an unreached port", async () => {
  const read = await sealedRead([{ value: "PRIVATE_BRANCH" }]);
  const resolveSource = async () => createResultDataGraphSource({ binding, occurrences: [{ occurrenceId: "read", read }] });
  const yes = await runAutomationStudioResultDataGraph({ value: branchGraph(), revision: 1, runId: "branch", resolveSource, inputs: { threshold: 0 } });
  expect(recordsOf(yes)).toEqual([{ value: "PRIVATE_BRANCH" }]);
  expect(yes.trace?.attempts.find(attempt => attempt.nodeId === "branch")?.route).toBe("true");
  const no = await runAutomationStudioResultDataGraph({ value: branchGraph(), revision: 1, runId: "branch", resolveSource, inputs: { threshold: 1 } });
  expect(no).toMatchObject({ status: "failed", issues: [{ code: "data_graph.output_unreached" }] });
  expect(no.trace?.attempts.find(attempt => attempt.nodeId === "branch")?.route).toBe("false");
  expect(automationStudioResultDataGraphData.of(no)).toBeUndefined();
  const expressions: JsonObject[] = [{ field: "records.0.value" }, { field: "records.0.missing" }, { value: false }, { value: 0 }];
  const expected = ["PRIVATE_BRANCH", null, false, 0];
  for (const [index, expression] of expressions.entries()) {
    const result = await runAutomationStudioResultDataGraph({ value: expressionGraph(expression), revision: 1, runId: "scalar", resolveSource });
    expect(result.status).toBe("succeeded");
    const output = automationStudioResultDataGraphData.of(result)?.output;
    expect(output?.kind).toBe("value");
    if (output?.kind === "value") expect(output.value).toBe(expected[index]);
    expect(JSON.stringify(result)).not.toContain("PRIVATE_BRANCH");
  }
});

it("executes inner join independently of source order and retains joined contributor lineage", async () => {
  const left = await sealedRead([{ id: 1, text: "PRIVATE_INNER" }, { id: 2 }], "capture.inner_left");
  const right = await sealedRead([{ id: 1, found: true }], "capture.inner_right");
  const value = declaration([{ id: "joined", kind: "join", with: { step: "other" }, on: [{ left: "id", right: "id" }], how: "inner" }]);
  value.graph.nodes.splice(2, 0, { id: "other", definitionId: "builtin.data.result-source", definitionVersion: "1.0.0", parameterValues: { source: "other" } });
  value.sources.other = { stepKey: "s2", outputId: "rowsAlias" };
  value.graph.edges = value.graph.edges.filter(edge => edge.id !== "control1");
  value.graph.edges.push({ id: "other_control", sourceNodeId: "source", sourcePortId: "success", targetNodeId: "other", targetPortId: "in" }, { id: "join_control", sourceNodeId: "other", sourcePortId: "success", targetNodeId: "joined", targetPortId: "in" }, { id: "other_records", sourceNodeId: "other", sourcePortId: "records", targetNodeId: "joined", targetPortId: "right" });
  const result = await runAutomationStudioResultDataGraph({ value, revision: 1, runId: "inner", resolveSource: async requested => createResultDataGraphSource({ binding: requested, occurrences: [{ occurrenceId: requested.stepKey, read: requested.stepKey === "s1" ? left : right }] }) });
  expect(recordsOf(result)).toEqual([{ id: 1, text: "PRIVATE_INNER", found: true }]);
  const output = automationStudioResultDataGraphData.of(result)?.output;
  expect(output?.kind === "records" && output.records[0]?.lineage.filter(entry => entry.source.kind === "read").map(entry => entry.source.kind === "read" && entry.source.readId)).toEqual(["s1", "s2"]);
  expect(JSON.stringify(result)).not.toContain("PRIVATE_INNER");
});
