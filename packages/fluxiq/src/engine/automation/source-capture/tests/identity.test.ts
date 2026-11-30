import { expect, it } from "vitest";
import type { AutomationStudioFlowDocument } from "../../tests/fixture-contracts.ts";
import type { AutomationStudioFlowNode } from "../../../../flows/executable/graph/index.ts";
import { runAutomationStudioGraph } from "../../graph-run.ts";
import { automationStudioCallAcrossBoundary } from "../../composite/index.ts";
import { automationStudioChildInvocation } from "../../frames/index.ts";
import { executeAutomationStudioNode } from "../../node-execution/index.ts";
import { automationStudioRunState } from "../../state/index.ts";
import { automationStudioTraceWithholding } from "../../trace/index.ts";
import type { AutomationStudioGraphExecutionOptions } from "../../contracts.ts";
import { sealedRead, edge, node } from "../../data-graph/tests/index.ts";
import type { AutomationStudioSourceCapturedEvent } from "../index.ts";

function graph(flowId: string, nodes: AutomationStudioFlowNode[]): AutomationStudioFlowDocument {
  return { schemaVersion: "0.1", flowId, ownerKind: "routine", ownerId: "routine", name: flowId, createdAt: 1, updatedAt: 1, nodes, edges: nodes.slice(1).map((item, index) => edge("control" + index, nodes[index]!.id, "success", item.id, "in")) };
}

it("issues distinct ordered occurrences through actual ForEach visits, read retries and nested Call Subflows", async () => {
  const reads = await Promise.all([0, 1, 2].map(index => sealedRead([{ value: "PRIVATE_NESTED_" + index }], "capture.nested." + index)));
  const events: AutomationStudioSourceCapturedEvent[] = [];
  const leaf = graph("leaf", [node("read", "test.read")]);
  const middle = graph("middle", [node("call_leaf", "builtin.control.call-subflow", { subflowId: "leaf", inputs: {} })]);
  const root = graph("root", [node("items", "builtin.data.constant", { value: [1, 2] }), node("each", "builtin.control.for-each"), node("call_middle", "builtin.control.call-subflow", { subflowId: "middle", inputs: {} }), node("end", "builtin.control.end")]);
  root.edges = [edge("begin", "items", "success", "each", "in"), edge("items", "items", "value", "each", "items"), edge("body", "each", "body", "call_middle", "in"), edge("back", "call_middle", "success", "each", "in"), edge("done", "each", "done", "end", "in")];
  let dispatched = 0;
  const trace = await runAutomationStudioGraph(root, {
    subflowGraphs: { load: async id => id === "leaf" ? { subflowId: "leaf", graphRevision: 1, graph: leaf } : id === "middle" ? { subflowId: "middle", graphRevision: 1, graph: middle } : undefined },
    nativeNodeExecutor: async () => ({ result: { status: "success", effects: [{ type: "policy.output.dispatch", payload: { outputId: "read", metadata: { datasetCaptureRequired: true } } }] } }),
    effectDispatcher: () => {
      const result = { outputs: { result: reads[dispatched++]! } };
      return dispatched === 1 ? { ...result, status: "failed", failure: { category: "action_failed", code: "test.transient", retryable: true, stage: "dispatch", effect: "unacted" } } : { ...result, status: "success" };
    },
    resolveActionEffect: () => ({ effectClass: "observe", permissionConsequences: [] }),
    retryPolicy: { maxAttempts: 2, backoffMs: [] }, delay: async () => undefined, allowLlmDiagnosis: false,
    sourceCaptured: event => { events.push(event); }
  });
  expect(trace.status).toBe("succeeded");
  expect(events.map(event => event.status)).toEqual(["failed", "succeeded", "succeeded"]);
  expect(new Set(events.map(event => event.occurrenceId)).size).toBe(3);
  expect(events.map(event => event.occurrenceId.split(".").at(-1))).toEqual(["1", "2", "3"]);
  expect(new Set(events.map(event => event.occurrenceId.slice(0, event.occurrenceId.lastIndexOf(".")))).size).toBe(1);
  expect(events[0]?.invocationId).toBe(events[1]?.invocationId);
  expect(events[2]?.invocationId).not.toBe(events[1]?.invocationId);
  expect(events[0]?.attemptId).not.toBe(events[1]?.attemptId);
  expect(events[0]?.callFlowAttemptPath).toHaveLength(2);
  expect(events[2]?.callFlowAttemptPath).not.toEqual(events[1]?.callFlowAttemptPath);
  expect(JSON.stringify({ events, trace })).not.toContain("PRIVATE_NESTED_");
});

it("distinguishes actual composite whole-child retries even when their public attempt/path tuple is identical", async () => {
  const reads = [await sealedRead([{ value: "PRIVATE_RETRY_FIRST" }], "capture.retry.first"), await sealedRead([{ value: "PRIVATE_RETRY_FINAL" }], "capture.retry.final")];
  const events: AutomationStudioSourceCapturedEvent[] = [];
  const child = graph("child", [node("read", "builtin.policy.action", { outputId: "test.read" })]);
  let dispatched = 0;
  let composites = 0;
  const trace = await runAutomationStudioGraph(graph("parent", [node("call", "test.composite")]), {
    compositeExecutor: async ({ options }) => {
      composites += 1;
      return await automationStudioCallAcrossBoundary({ contract: { interface: { inputs: [], outputs: [] }, errors: [] }, bindings: {}, callInputs: {}, parentOptions: options, maxAttempts: 2,
        frame: inputs => automationStudioChildInvocation(options.invocation, { callNodeId: "call", subflowId: null, graph: child, graphRevision: 1, inputs }),
        runChild: options => runAutomationStudioGraph(child, options), executedTrace: trace => trace, failedMessage: "Child failed." });
    },
    effectDispatcher: () => {
      const outputs = { result: reads[dispatched++]! };
      return dispatched === 1 ? { status: "failed", outputs, failure: { category: "action_failed", code: "test.refused", retryable: false, stage: "dispatch", effect: "unacted" } } : { status: "success", outputs };
    },
    resolveActionEffect: () => ({ effectClass: "observe", permissionConsequences: [] }), allowLlmDiagnosis: false,
    sourceCaptured: event => { events.push(event); }
  });
  expect(trace.status).toBe("succeeded");
  expect(composites).toBe(1);
  expect(events).toHaveLength(2);
  expect(events.map(event => [event.nodeId, event.attemptId, event.callFlowAttemptPath, event.effectOrdinal])).toEqual([
    ["read", "read.attempt.1", ["call.attempt.1"], 0], ["read", "read.attempt.1", ["call.attempt.1"], 0]
  ]);
  expect(events[0]?.occurrenceId).not.toBe(events[1]?.occurrenceId);
  expect(events[0]?.invocationId).not.toBe(events[1]?.invocationId);
  expect(events.map(event => event.occurrenceId.split(".").at(-1))).toEqual(["1", "2"]);
  expect(events.map(event => event.source.datasetCaptures[0]?.captureId)).toEqual(["capture.retry.first", "capture.retry.final"]);
  expect(JSON.stringify({ events, trace })).not.toContain("PRIVATE_RETRY_");
});

it("keeps standalone execute dispatches distinct when a caller reuses attempt labels without an invocation frame", async () => {
  const read = await sealedRead([{ value: "PRIVATE_STANDALONE" }]);
  const events: AutomationStudioSourceCapturedEvent[] = [];
  const flow = graph("standalone", [node("read", "test.read")]);
  const options: AutomationStudioGraphExecutionOptions = {
    nativeNodeExecutor: async () => ({ result: { status: "success", effects: [{ type: "policy.output.dispatch", payload: { outputId: "read", metadata: { datasetCaptureRequired: true } } }] } }),
    effectDispatcher: () => ({ status: "success", outputs: { result: read } }),
    sourceCaptured: event => { events.push(event); }
  };
  for (let index = 0; index < 2; index += 1) await executeAutomationStudioNode(flow, flow.nodes[0]!, {}, options, 1, automationStudioTraceWithholding(), automationStudioRunState());
  expect(events).toHaveLength(2);
  expect(events[0]?.attemptId).toBe(events[1]?.attemptId);
  expect(events[0]?.invocationId).toBeUndefined();
  expect(events[1]?.invocationId).toBeUndefined();
  expect(events[0]?.occurrenceId).not.toBe(events[1]?.occurrenceId);
  expect(events.map(event => event.occurrenceId.split(".").at(-1))).toEqual(["1", "2"]);
  expect(JSON.stringify(events)).not.toContain("PRIVATE_STANDALONE");
});
