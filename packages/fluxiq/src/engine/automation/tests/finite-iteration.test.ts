import { describe, expect, it } from "vitest";
import type { JsonValue } from "../../../core/index.ts";
import type { AutomationStudioGraphExecutionOptions } from "../contracts.ts";
import { runAutomationStudioGraph } from "../graph-run.ts";
import type { AutomationStudioFlowDocument } from "./fixture-contracts.ts";

function listFlow(bodyLength = 1): AutomationStudioFlowDocument {
  const bodies = Array.from({ length: bodyLength }, (_, index) => ({ id: `body${index}`, definitionId: "test.body" }));
  return {
    schemaVersion: "0.1", flowId: "finite", ownerKind: "task", ownerId: "task", name: "Complete finite input", createdAt: 1, updatedAt: 1,
    nodes: [{ id: "list", definitionId: "test.list" }, { id: "each", definitionId: "builtin.control.for-each" }, ...bodies, { id: "end", definitionId: "builtin.control.end" }],
    edges: [
      { id: "start", sourceNodeId: "list", sourcePortId: "success", targetNodeId: "each", targetPortId: "in" },
      { id: "items", sourceNodeId: "list", sourcePortId: "items", targetNodeId: "each", targetPortId: "items" },
      { id: "body", sourceNodeId: "each", sourcePortId: "body", targetNodeId: bodies[0]!.id, targetPortId: "in" },
      ...bodies.map((node, index) => ({ id: `back${index}`, sourceNodeId: node.id, sourcePortId: "success", targetNodeId: bodies[index + 1]?.id ?? "each", targetPortId: "in" })),
      { id: "done", sourceNodeId: "each", sourcePortId: "done", targetNodeId: "end", targetPortId: "in" }
    ]
  };
}

function executor(items: JsonValue[], body?: () => void): NonNullable<AutomationStudioGraphExecutionOptions["nativeNodeExecutor"]> {
  return async ({ node }) => {
    if (node.definitionId === "test.list") return { result: { status: "success", route: "success", outputs: { items } } };
    if (node.definitionId === "test.body") {
      body?.();
      return { result: { status: "success", route: "success", outputs: {} } };
    }
    return undefined;
  };
}

describe("finite iteration work allowance", () => {
  it("finishes an actual finite graph execution beyond 100000 steps", async () => {
    let bodies = 0;
    const trace = await runAutomationStudioGraph(listFlow(), { nativeNodeExecutor: executor(Array.from({ length: 50001 }, (_, index) => index), () => { bodies += 1; }) });
    expect(trace.status).toBe("succeeded");
    expect(bodies).toBe(50001);
    expect(trace.attempts.length).toBeGreaterThan(100000);
    expect(trace.values["each.index"]).toBe(50000);
  }, 120000);

  it("does not estimate a legitimate body as 50 steps", async () => {
    let bodies = 0;
    const trace = await runAutomationStudioGraph(listFlow(300), { nativeNodeExecutor: executor([1, 2], () => { bodies += 1; }) });
    expect(trace.status).toBe("succeeded");
    expect(bodies).toBe(600);
  });

  it("keeps an explicit run budget absolute and honours cancellation", async () => {
    const budget = await runAutomationStudioGraph(listFlow(), { maxSteps: 5, nativeNodeExecutor: executor([1, 2, 3, 4]) });
    expect(budget.status).toBe("failed");
    expect(budget.attempts).toHaveLength(5);
    const abort = new AbortController();
    const cancelled = await runAutomationStudioGraph(listFlow(), { signal: abort.signal, nativeNodeExecutor: executor([1, 2, 3], () => { abort.abort(); }) });
    expect(cancelled.status).toBe("cancelled");
  });

  it("does not replenish a cyclic body or a root loop reset with a fresh array", async () => {
    const cyclic = listFlow();
    cyclic.edges = cyclic.edges.map(edge => edge.id === "back0" ? { ...edge, targetNodeId: "body0" } : edge);
    const stuck = await runAutomationStudioGraph(cyclic, { nativeNodeExecutor: executor([1]) });
    expect(stuck.status).toBe("failed");
    expect(stuck.attempts.length).toBeLessThan(300);
    // A fresh list of the same items each turn is nothing new; a turn with a new item in it is (t1131 finding 3).
    const reset = listFlow();
    reset.nodes = reset.nodes.filter(node => node.id !== "end");
    reset.edges = reset.edges.map(edge => edge.id === "done" ? { ...edge, targetNodeId: "list" } : edge);
    let arrays = 0;
    const repeated = await runAutomationStudioGraph(reset, { startNodeId: "list", nativeNodeExecutor: async ({ node }) => node.definitionId === "test.list" ? { result: { status: "success", route: "success", outputs: { items: [{ name: "The same", $handle: ++arrays }] } } } : node.definitionId === "test.body" ? { result: { status: "success", route: "success" } } : undefined });
    expect(repeated.status).toBe("failed");
    expect(repeated.attempts.length).toBeLessThan(300);
    let turns = 0;
    const onward = await runAutomationStudioGraph(reset, { startNodeId: "list", nativeNodeExecutor: async ({ node }) => node.definitionId === "test.list" ? { result: { status: "success", route: "success", outputs: { items: [Math.min(++turns, 200)] } } } : node.definitionId === "test.body" ? { result: { status: "success", route: "success" } } : undefined });
    expect(onward.status).toBe("failed");
    expect(turns).toBeGreaterThan(200);
  });

  it("accounts for nested finite occurrences and freezes each occurrence's initial extent", async () => {
    const graph = listFlow();
    graph.nodes = graph.nodes.filter(node => node.id !== "body0");
    graph.nodes.push({ id: "inner", definitionId: "builtin.control.for-each" }, { id: "inside", definitionId: "test.body" });
    graph.edges = graph.edges.filter(edge => edge.id !== "body" && edge.id !== "back0");
    graph.edges.push(
      { id: "inner-start", sourceNodeId: "each", sourcePortId: "body", targetNodeId: "inner", targetPortId: "in" },
      { id: "inner-items", sourceNodeId: "list", sourcePortId: "items", targetNodeId: "inner", targetPortId: "items" },
      { id: "inner-body", sourceNodeId: "inner", sourcePortId: "body", targetNodeId: "inside", targetPortId: "in" },
      { id: "inner-back", sourceNodeId: "inside", sourcePortId: "success", targetNodeId: "inner", targetPortId: "in" },
      { id: "outer-back", sourceNodeId: "inner", sourcePortId: "done", targetNodeId: "each", targetPortId: "in" }
    );
    let bodies = 0;
    const nested = await runAutomationStudioGraph(graph, { nativeNodeExecutor: executor([1, 2, 3], () => { bodies += 1; }) });
    expect(nested.status).toBe("succeeded");
    expect(bodies).toBe(9);
    const mutable: JsonValue[] = [1];
    let mutations = 0;
    const fixed = await runAutomationStudioGraph(listFlow(), { nativeNodeExecutor: executor(mutable, () => { mutable.push(++mutations); }) });
    expect(fixed.status).toBe("succeeded");
    expect(mutations).toBe(1);
    expect(fixed.values["each.count"]).toBe(1);
  });
});
