// A stored row is told apart by its own fields (t1131 N2): what a read mints
// afresh each time (`progress/minted-field.ts`) is no part of the row, so the
// same rows read again store nothing new, for a Repeat, for a bare cycle and for
// a list entered again.
import { describe, expect, it } from "vitest";
import type { JsonValue } from "../../../../../core/index.ts";
import type { AutomationStudioFlowDocument } from "../../fixture-contracts.ts";
import type { AutomationStudioFlowNode } from "../../../../../flows/executable/graph/index.ts";
import { runAutomationStudioGraph, type AutomationStudioGraphExecutionOptions } from "../../../index.ts";

const edge = (sourceNodeId: string, sourcePortId: string, targetNodeId: string, targetPortId = "in") => ({ id: `${sourceNodeId}.${sourcePortId}.${targetNodeId}.${targetPortId}`, sourceNodeId, sourcePortId, targetNodeId, targetPortId });
const hostStep = (id: string): AutomationStudioFlowNode => ({ id, definitionId: "test.step" });
const START: AutomationStudioFlowNode = { id: "start", definitionId: "builtin.control.start" };
const END: AutomationStudioFlowNode = { id: "end", definitionId: "builtin.control.end" };
const flowOf = (nodes: AutomationStudioFlowNode[], edges: AutomationStudioFlowDocument["edges"]): AutomationStudioFlowDocument => ({ schemaVersion: "0.1", flowId: "flow.minted-rows", ownerKind: "routine", ownerId: "routine.test", name: "Minted rows", createdAt: 1, updatedAt: 1, nodes, edges });

/** Host steps past which a run is stopped, so one with no end fails its test instead of hanging it. */
const STOPPED_AFTER = 2_000;

/** A host that shows no state: `read` stores what `rows` answers, given how many reads there have been. */
function host(rows: (reads: number) => JsonValue[]): Partial<AutomationStudioGraphExecutionOptions> {
  const stop = new AbortController();
  let reads = 0;
  let total = 0;
  return {
    delay: async () => undefined,
    signal: stop.signal,
    nativeNodeExecutor: async ({ node: { id, definitionId } }) => {
      if (definitionId !== "test.step") return undefined;
      total += 1;
      if (total > STOPPED_AFTER) stop.abort();
      if (id !== "read") return { result: { status: "success", route: "success", outputs: { ok: true } } };
      reads += 1;
      return { result: { status: "success", route: "success", outputs: { ok: true, records: rows(reads) } } };
    }
  };
}
/** The same two rows on every read, each with a handle and an evidence reference the read mints afresh. */
const sameRows = (reads: number): JsonValue[] => ["First", "Second"].map((title, row) => ({ title, $handle: `h${reads}.${row}`, evidenceRef: `e${reads}.${row}` }));

describe("t1131 N2: the same rows read again, with what a read mints afresh", () => {
  it("are no progress for a Repeat, which fails once three passes in a row stored nothing new", async () => {
    const flow = flowOf([START, { id: "again", definitionId: "builtin.control.repeat" }, hostStep("read"), hostStep("onward"), END], [edge("start", "success", "again"), edge("again", "body", "read"), edge("read", "success", "onward"), edge("onward", "success", "again"), edge("again", "done", "end")]);
    const trace = await runAutomationStudioGraph(flow, host(sameRows));
    expect(trace.failure).toMatchObject({ code: "repeat.no_progress" });
    // The first pass stored them; the next three stored nothing the loop had not.
    expect(trace.attempts.filter((attempt) => attempt.nodeId === "again" && attempt.route === "body")).toHaveLength(4);
  }, 60_000);

  it("are no progress for a bare cycle, which ends at the steps a run may take without it", async () => {
    const flow = flowOf([START, hostStep("read"), hostStep("onward")], [edge("start", "success", "read"), edge("read", "success", "onward"), edge("onward", "success", "read")]);
    const trace = await runAutomationStudioGraph(flow, host(sameRows));
    expect(trace.status).toBe("failed");
    // start, read and onward for the first time and the second read, whose rows are the first the frame weighs, then 250 steps with nothing new.
    expect(trace.attempts).toHaveLength(4 + 250);
    expect(trace.message).toMatch(/^The run made no progress for 250 steps in a row, the ones after node read \(step 4 of the run\)/u);
  }, 60_000);

  it("are still new rows when their own fields differ", async () => {
    const flow = flowOf([START, { id: "again", definitionId: "builtin.control.repeat" }, hostStep("read"), hostStep("onward"), END], [edge("start", "success", "again"), edge("again", "body", "read"), edge("read", "success", "onward"), edge("onward", "success", "again"), edge("onward", "ended", "end"), edge("again", "done", "end")]);
    const options = host((reads) => [{ title: `Row ${reads}`, $handle: `h${reads}` }]);
    const native = options.nativeNodeExecutor!;
    let onwards = 0;
    const trace = await runAutomationStudioGraph(flow, { ...options, nativeNodeExecutor: async (input) => {
      if (input.node.id !== "onward") return native(input);
      onwards += 1;
      return { result: { status: "success", route: onwards === 40 ? "ended" : "success", outputs: { ok: true } } };
    } });
    expect(trace.status).toBe("succeeded");
    expect(trace.attempts.filter((attempt) => attempt.nodeId === "read")).toHaveLength(40);
  }, 60_000);
});
