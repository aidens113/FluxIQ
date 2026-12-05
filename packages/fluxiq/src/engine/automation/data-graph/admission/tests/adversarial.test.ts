import { expect, it, vi } from "vitest";
import type { JsonObject } from "../../../../../core/index.ts";
import { getAutomationNodeDefinition } from "../../../../../components/automation/index.ts";
import * as canonical from "../../../graph-run.ts";
import { runAutomationStudioResultDataGraph, createResultDataGraphSource } from "../../index.ts";
import { binding, declaration, node, sealedRead } from "../../tests/index.ts";
import * as processing from "../../../../../components/automation/data/processing/index.ts";

it("refuses all forbidden implementations even when unreachable or carrying forged purity annotations", async () => {
  const resolveSource = vi.fn();
  const execute = vi.spyOn(canonical, "runAutomationStudioGraph");
  try {
    for (const definitionId of ["builtin.policy.action", "builtin.control.call-subflow", "builtin.data.constant", "test.native", "builtin.code.execute"]) {
      const value = declaration();
      value.graph.nodes.push(node("forbidden", definitionId));
      const result = await runAutomationStudioResultDataGraph({ value, revision: 1, runId: "refusal", resolveSource });
      expect(result.status).toBe("failed");
      expect(result.issues.some(issue => issue.code === "data_graph.implementation_forbidden")).toBe(true);
    }
    const value = declaration();
    Object.assign(value.graph.nodes[1]!, { metadata: { class: "data", effects: "none", pure: true } });
    expect((await runAutomationStudioResultDataGraph({ value, revision: 1, runId: "forged", resolveSource })).status).toBe("failed");
    expect(resolveSource).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  } finally { execute.mockRestore(); }
});

it("refuses callbacks, Flow maps, sinks, external joins, embedded routing, state binding and malformed regex before I/O", async () => {
  const resolveSource = vi.fn();
  const execute = vi.spyOn(canonical, "runAutomationStudioGraph");
  const steps: JsonObject[] = [
    { id: "bad", kind: "transform", callback: "external" },
    { id: "bad", kind: "map", target: { fluxNode: "other" }, inputs: {} },
    { id: "bad", kind: "sink", to: { type: "dataset", name: "copy" } },
    { id: "bad", kind: "join", with: { dataset: { datasetId: "foreign" } }, on: [{ left: "id", right: "id" }] },
    { id: "bad", kind: "limit", count: 1, input: "other" },
    { id: "bad", kind: "filter", where: { value: { $state: { path: "raw" } } } },
    { id: "bad", kind: "regex", from: { field: "text" }, pattern: "(", as: "match" },
    { id: "other_id", kind: "limit", count: 1 }
  ];
  try {
    for (const step of steps) {
      const value = declaration([step]);
      value.graph.nodes[2]!.id = "bad";
      expect((await runAutomationStudioResultDataGraph({ value, revision: 1, runId: "refusal", resolveSource })).status).toBe("failed");
    }
    expect(resolveSource).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  } finally { execute.mockRestore(); }
});

it("rejects extra run capabilities instead of dispatching model/native/effect/collector callbacks", async () => {
  const callback = vi.fn();
  const resolveSource = vi.fn();
  const input = { value: declaration(), revision: 1, runId: "refusal", resolveSource };
  for (const key of ["effectDispatcher", "nativeNodeExecutor", "compositeExecutor", "sourceCaptured", "onRecordBatch", "nodeExecutionPolicy", "resultGraph", "hostRuntime", "repairIncident"]) {
    const result = await runAutomationStudioResultDataGraph({ ...input, [key]: callback });
    expect(result).toMatchObject({ status: "failed", issues: [{ code: "data_graph.invalid_run_input" }] });
  }
  expect(callback).not.toHaveBeenCalled();
  expect(resolveSource).not.toHaveBeenCalled();
});

it("rechecks actual registry implementations and descriptors after source resolution without calling a substituted implementation", async () => {
  const read = await sealedRead([{ id: 1 }]);
  const definition = getAutomationNodeDefinition("builtin.data.result-source")!;
  const original = definition.execute!;
  const outputs = definition.outputs;
  const altered = vi.fn(() => { throw new Error("PRIVATE_SUBSTITUTE"); });
  try {
    for (const change of ["implementation", "descriptor"]) {
      const result = await runAutomationStudioResultDataGraph({ value: declaration(), revision: 1, runId: "changed", resolveSource: async () => {
        if (change === "implementation") definition.execute = altered;
        else definition.outputs = [...outputs, { id: "injected", label: "Injected", valueType: "any", role: "data" }];
        return createResultDataGraphSource({ binding, occurrences: [{ occurrenceId: "read", read }] });
      } });
      expect(result.status).toBe("failed");
      expect(result.source?.datasetCaptures[0]?.captureId).toBe("capture.one");
      expect(JSON.stringify(result)).not.toContain("PRIVATE_SUBSTITUTE");
      definition.execute = original;
      definition.outputs = outputs;
    }
    expect(altered).not.toHaveBeenCalled();
  } finally {
    definition.execute = original;
    definition.outputs = outputs;
  }
});

it("refuses changed actual prepared parameters at canonical dispatch before executing that operation", async () => {
  const read = await sealedRead([{ id: 1 }, { id: 2 }]);
  const original = canonical.runAutomationStudioGraph;
  const kernel = vi.spyOn(processing, "executePureDataStep");
  const execute = vi.spyOn(canonical, "runAutomationStudioGraph").mockImplementation((graph, options, onExecuted) => original({ ...graph, nodes: graph.nodes.map(node => node.id === "limited" ? { ...node, parameterValues: { step: { id: "limited", kind: "limit", count: 2 } } } : node) }, options, onExecuted));
  try {
    const result = await runAutomationStudioResultDataGraph({ value: declaration([{ id: "limited", kind: "limit", count: 1 }]), revision: 1, runId: "altered", resolveSource: async () => createResultDataGraphSource({ binding, occurrences: [{ occurrenceId: "read", read }] }) });
    expect(result.status).toBe("failed");
    expect(result.trace?.attempts.find(attempt => attempt.nodeId === "limited")?.message).toBe("data_graph.execution_forbidden");
    expect(result.source?.datasetCaptures[0]?.recordCount).toBe(2);
    expect(kernel).not.toHaveBeenCalled();
  } finally {
    kernel.mockRestore();
    execute.mockRestore();
  }
});
