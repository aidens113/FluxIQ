// A loop's progress across the frames of one run (t1131 findings 2, 3 and 4): a
// pass that is a call weighs what the child did, and a handler's body takes the
// steps it needs.
import { describe, expect, it } from "vitest";
import type { AutomationStudioFlowDocument } from "../../fixture-contracts.ts";
import type { AutomationStudioFlowNode } from "../../../../../flows/executable/graph/index.ts";
import { runAutomationStudioGraph, type AutomationStudioGraphExecutionOptions } from "../../../index.ts";
import { closer, fact, line, page, pageOptions, press } from "../../../lifecycle-run/tests/wiring-fixtures.ts";

const edge = (sourceNodeId: string, sourcePortId: string, targetNodeId: string, targetPortId = "in") => ({ id: `${sourceNodeId}.${sourcePortId}.${targetNodeId}.${targetPortId}`, sourceNodeId, sourcePortId, targetNodeId, targetPortId });
const hostStep = (id: string): AutomationStudioFlowNode => ({ id, definitionId: "test.step" });
const flowOf = (flowId: string, nodes: AutomationStudioFlowNode[], edges: AutomationStudioFlowDocument["edges"]): AutomationStudioFlowDocument => ({ schemaVersion: "0.1", flowId, ownerKind: "routine", ownerId: "routine.test", name: "Frames", createdAt: 1, updatedAt: 1, nodes, edges });

describe("t1131 finding 2: a pass that is a call", () => {
  const child = flowOf("graph.child", [{ id: "c.start", definitionId: "builtin.control.start" }, hostStep("read"), { id: "c.end", definitionId: "builtin.control.end" }], [edge("c.start", "success", "read"), edge("read", "success", "c.end")]);
  const parent = flowOf(
    "graph.parent",
    [{ id: "start", definitionId: "builtin.control.start" }, { id: "again", definitionId: "builtin.control.repeat" }, { id: "call", definitionId: "builtin.control.call-subflow", parameterValues: { subflowId: "child" } }, hostStep("onward"), { id: "end", definitionId: "builtin.control.end" }],
    [edge("start", "success", "again"), edge("again", "body", "call"), edge("call", "success", "onward"), edge("onward", "success", "again"), edge("onward", "ended", "end")]
  );
  const options = (rowOf: (times: number) => string, last: number): AutomationStudioGraphExecutionOptions => {
    const times = { read: 0, onward: 0 };
    return {
      delay: async () => undefined,
      subflowGraphs: { load: async (subflowId) => (subflowId === "child" ? { subflowId, graph: child, graphRevision: 1 } : undefined) },
      nativeNodeExecutor: async ({ node }) => {
        if (node.definitionId !== "test.step") return undefined;
        const id = node.id === "read" ? "read" : "onward";
        times[id] += 1;
        return { result: { status: "success", route: id === "onward" && times.onward === last ? "ended" : "success", outputs: { ok: true, ...(id === "read" ? { records: [{ title: rowOf(times.read) }] } : {}) } } };
      }
    };
  };

  it("progresses on what the child stored, and stands still when the child stored nothing new", async () => {
    const onward = await runAutomationStudioGraph(parent, options((times) => `Row ${times}`, 120));
    expect(onward.status).toBe("succeeded");
    expect(onward.attempts.filter((attempt) => attempt.nodeId === "call")).toHaveLength(120);
    const still = await runAutomationStudioGraph(parent, options(() => "The same", 120));
    expect(still.failure).toMatchObject({ code: "repeat.no_progress" });
    expect(still.attempts.filter((attempt) => attempt.nodeId === "call")).toHaveLength(4);
  }, 60_000);
});

describe("t1131 finding 4: a handler's body", () => {
  it("runs whole, past the steps its run may take without progress", async () => {
    const current = page({ popup: true });
    const handler = closer("h", { event: "retry", scope: { kind: "nodes", nodeIds: ["s1"] }, when: [fact("popup")], completionCheck: [fact("cleared")] });
    // The body: 300 presses before the one that closes the popup.
    const presses = Array.from({ length: 300 }, (_, index) => ({ id: `h.step.${index}`, definitionId: "builtin.data.constant", parameterValues: { value: index } }));
    const body = { nodes: [...handler.nodes, ...presses], edges: [edge("h", "body", "h.step.0"), ...presses.map((step, index) => edge(step.id, "success", presses[index + 1]?.id ?? "h.close")), ...handler.edges.filter((each) => each.sourceNodeId !== "h")] };
    const trace = await runAutomationStudioGraph(line("graph.main", [press("s1")], [body]), pageOptions(current));

    expect(trace.status).toBe("succeeded");
    expect(current.landed).toEqual(["dismiss", "s1"]);
  }, 60_000);
});
