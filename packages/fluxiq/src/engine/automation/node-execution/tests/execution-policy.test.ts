import { expect, it, vi } from "vitest";
import { getAutomationNodeDefinition, type AutomationNodeDefinition } from "../../../../components/automation/index.ts";
import { runAutomationStudioGraph } from "../../graph-run.ts";
import type { AutomationStudioGraphExecutionOptions } from "../../contracts.ts";

it("preserves the builtin implementation receiver after actual admission", async () => {
  const definition = getAutomationNodeDefinition("builtin.data.constant")!;
  const original = definition.execute!;
  try {
    definition.execute = function(this: AutomationNodeDefinition) {
      expect(this).toBe(definition);
      return { status: "success", route: "success", outputs: { value: 7 } };
    };
    const trace = await runAutomationStudioGraph({ flowId: "receiver", nodes: [{ id: "constant", definitionId: definition.id }], edges: [] });
    expect(trace.status).toBe("succeeded");
    expect(trace.values.value).toBe(7);
  } finally { definition.execute = original; }
});

it("preserves the composite options receiver and checks its actual entry", async () => {
  const before = vi.fn(), after = vi.fn();
  const options: AutomationStudioGraphExecutionOptions = {
    compositeExecutor: async function(this: AutomationStudioGraphExecutionOptions) {
      expect(this.compositeExecutor).toBe(options.compositeExecutor);
      expect(this.nodeExecutionPolicy).toBe(options.nodeExecutionPolicy);
      return { result: { status: "success", route: "success", outputs: { value: 8 } } };
    },
    nodeExecutionPolicy: { before, after }
  };
  const trace = await runAutomationStudioGraph({ flowId: "receiver", nodes: [{ id: "composite", definitionId: "test.composite" }], edges: [] }, options);
  expect(trace.status).toBe("succeeded");
  expect(trace.values.value).toBe(8);
  expect(before).toHaveBeenCalledWith(expect.objectContaining({ consumer: "composite" }));
  expect(after).toHaveBeenCalledOnce();
});

it("checks returned effects before the canonical dispatcher can run", async () => {
  const dispatch = vi.fn();
  const trace = await runAutomationStudioGraph({ flowId: "effects", nodes: [{ id: "native", definitionId: "test.native" }], edges: [] }, {
    nativeNodeExecutor: async () => ({ result: { status: "success", effects: [{ type: "test.effect" }] } }),
    effectDispatcher: dispatch,
    nodeExecutionPolicy: { before() {}, after() { throw new Error("data_graph.effects_forbidden"); } }
  });
  expect(trace.status).toBe("failed");
  expect(dispatch).not.toHaveBeenCalled();
});
