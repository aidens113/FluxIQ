import { expect, it, vi } from "vitest";
import { ClientGatewayCommandContext } from "../../../../client-gateway/service/command-ledger/index.ts";
import { runAutomationStudioGraph } from "../../graph-run.ts";
import type { AutomationStudioGraphExecutionOptions } from "../../contracts.ts";
import { sealedRead } from "../../data-graph/tests/index.ts";
import { automationStudioDatasetCaptureData } from "../../records/source/index.ts";
import type { AutomationStudioSourceCapturedEvent } from "../index.ts";

function requiredRun(consume: () => Promise<void>, receipted: (ordinal: number) => boolean = () => true) {
  const ordinals = new WeakMap<object, number>();
  let issued = 0;
  const run: NonNullable<AutomationStudioGraphExecutionOptions["commandRun"]> = {
    signal: new AbortController().signal, acceptsComposite: () => false, own: start => start(), checkpoint: async () => undefined,
    context: async (_consumer, ordinal) => {
      const context = ClientGatewayCommandContext.issue({ projectId: "project", runId: "run", flowId: "commands", invocationId: "invocation", attemptId: "read.attempt." + ++issued, effectOrdinal: ordinal });
      ordinals.set(context, issued);
      return { capability: {}, context };
    },
    consume, stop: async () => undefined, receipted: context => receipted(ordinals.get(context)!), withdraw: () => false
  };
  return run;
}

it("retains a failed typed-storage capture event without consuming the receipted command", async () => {
  const read = await sealedRead([{ value: "PRIVATE_STORED_ORIGINAL" }]);
  const consume = vi.fn(async () => undefined);
  const events: AutomationStudioSourceCapturedEvent[] = [];
  const trace = await runAutomationStudioGraph({ flowId: "commands", nodes: [{ id: "read", definitionId: "builtin.policy.action", parameterValues: { outputId: "test.read", recordOutput: { datasetId: "answer", recordsPath: "records", schema: { schemaVersion: "0.1", fields: [{ id: "value", label: "Value", valueType: "string" }] }, writeMode: "append" } } }], edges: [] }, {
    commandRun: requiredRun(consume), resolveActionEffect: () => ({ effectClass: "observe", permissionConsequences: [] }),
    effectDispatcher: () => ({ status: "success", outputs: { result: read } }),
    onRecordBatch: () => { throw new Error("PRIVATE_STORAGE_ERROR"); },
    sourceCaptured: event => {
      expect(consume).not.toHaveBeenCalled();
      events.push(event);
    }
  });
  expect(trace.status).toBe("failed");
  // Records the Flow must save were lost: the act's receipt stays unconsumed, which latches the run.
  expect(consume).not.toHaveBeenCalled();
  expect(events).toHaveLength(1);
  expect(events[0]?.status).toBe("failed");
  expect(events[0]?.source.datasetCaptures[0]?.captureId).toBe("capture.one");
  expect(automationStudioDatasetCaptureData.of(events[0]?.read)?.records[0]?.value).toBe("PRIVATE_STORED_ORIGINAL");
  expect(JSON.stringify({ events, trace })).not.toContain("PRIVATE_");
});

it("keeps an unreceipted command's stronger failure and exposes no issued read capability for that command", async () => {
  const reads = [await sealedRead([{ value: "PRIVATE_FIRST" }], "capture.first"), await sealedRead([{ value: "PRIVATE_UNKNOWN" }], "capture.unknown")];
  const consume = vi.fn(async () => undefined);
  const events: AutomationStudioSourceCapturedEvent[] = [];
  let dispatched = 0;
  const nodes = ["first", "unknown"].map(id => ({ id, definitionId: "builtin.policy.action", parameterValues: { outputId: "test.read" } }));
  const trace = await runAutomationStudioGraph({ flowId: "commands", nodes, edges: [{ id: "next", sourceNodeId: "first", sourcePortId: "success", targetNodeId: "unknown", targetPortId: "in" }] }, {
    commandRun: requiredRun(consume, ordinal => ordinal === 1), resolveActionEffect: () => ({ effectClass: "observe", permissionConsequences: [] }),
    effectDispatcher: () => ({ status: "success", outputs: { result: reads[dispatched++]! } }),
    sourceCaptured: event => {
      events.push(event);
      if (event.status === "failed") throw new Error("PRIVATE_UNKNOWN_CALLBACK");
    }
  });
  expect(trace.status).toBe("failed");
  expect(consume).toHaveBeenCalledOnce();
  expect(events.map(event => event.status)).toEqual(["succeeded", "failed"]);
  expect(events[1]?.source.sourceState).toBe("failed");
  expect(automationStudioDatasetCaptureData.of(events[1]?.read)).toBeUndefined();
  expect(trace.attempts.at(-1)?.failure?.code).toBe("executor.required_outcome_unknown");
  expect(trace.attempts.at(-1)?.outputs.sourceCaptureCollection).toMatchObject({ code: "source_capture.collection_failed" });
  expect(JSON.stringify({ events, trace })).not.toContain("PRIVATE_");
});
