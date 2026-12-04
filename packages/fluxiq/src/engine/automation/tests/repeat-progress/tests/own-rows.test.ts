// A row is progress by what it holds that the run was given (t1131 N3). What
// the run makes itself, a loop's pass number, a sum over it, a random number, a
// variable only such values were written to, makes no row new, so a loop that
// only numbers its own passes ends as one that stores the same row again does.
// A row holding anything a host gave that the loop had not stored is still new.
import { describe, expect, it } from "vitest";
import type { JsonValue } from "../../../../../core/index.ts";
import type { AutomationStudioFlowDocument } from "../../fixture-contracts.ts";
import type { AutomationStudioFlowNode } from "../../../../../flows/executable/graph/index.ts";
import { runAutomationStudioGraph, type AutomationStudioGraphExecutionOptions, type AutomationStudioGraphExecutionTrace } from "../../../index.ts";

const edge = (sourceNodeId: string, sourcePortId: string, targetNodeId: string, targetPortId = "in") => ({ id: `${sourceNodeId}.${sourcePortId}.${targetNodeId}.${targetPortId}`, sourceNodeId, sourcePortId, targetNodeId, targetPortId });
const bound = (path: string): JsonValue => ({ $state: { path } });
const hostStep = (id: string): AutomationStudioFlowNode => ({ id, definitionId: "test.step" });
const START: AutomationStudioFlowNode = { id: "start", definitionId: "builtin.control.start" };
const END: AutomationStudioFlowNode = { id: "end", definitionId: "builtin.control.end" };
const AGAIN: AutomationStudioFlowNode = { id: "again", definitionId: "builtin.control.repeat" };
const flowOf = (nodes: AutomationStudioFlowNode[], edges: AutomationStudioFlowDocument["edges"]): AutomationStudioFlowDocument => ({ schemaVersion: "0.1", flowId: "flow.own-rows", ownerKind: "routine", ownerId: "routine.test", name: "Own rows", createdAt: 1, updatedAt: 1, nodes, edges });
const recordOutput: JsonValue = { datasetId: "numbered", recordsPath: "records", writeMode: "append", schema: { schemaVersion: "0.1", fields: [{ id: "n", label: "N", valueType: "number" }, { id: "title", label: "Title", valueType: "string" }] } };
/** Write Records, its rows written out field by field. */
const write = (row: Record<string, JsonValue>): AutomationStudioFlowNode => ({ id: "write", definitionId: "builtin.data.write-records", parameterValues: { recordOutput, records: [row] } });

/** Host steps past which a run is stopped, so one with no end fails its test instead of hanging it. */
const STOPPED_AFTER = 400;
/** And how long a run that asks no host anything may go on before it is stopped the same way. */
const STOPPED_AFTER_MS = 20_000;

/** A host that shows no state and stores nothing: `title` is what its `read` step answers each time, and it ends the loop after `passes` reads when that is given. */
function host(title: (reads: number) => string = () => "the same", passes?: number): Partial<AutomationStudioGraphExecutionOptions> {
  const stop = new AbortController();
  let reads = 0;
  let total = 0;
  return {
    delay: async () => undefined,
    signal: AbortSignal.any([stop.signal, AbortSignal.timeout(STOPPED_AFTER_MS)]),
    nativeNodeExecutor: async ({ node: { id, definitionId } }) => {
      if (definitionId !== "test.step") return undefined;
      total += 1;
      if (total > STOPPED_AFTER) stop.abort();
      if (id !== "read") return { result: { status: "success", route: "success", outputs: { ok: true } } };
      reads += 1;
      return { result: { status: "success", route: passes !== undefined && reads > passes ? "ended" : "success", outputs: { title: title(reads) } } };
    }
  };
}
const passes = (trace: AutomationStudioGraphExecutionTrace) => trace.attempts.filter((attempt) => attempt.nodeId === "again" && attempt.route === "body").length;
const wrote = (trace: AutomationStudioGraphExecutionTrace) => trace.attempts.filter((attempt) => attempt.nodeId === "write" && attempt.status === "succeeded").length;

/** start -> again.body -> the body in a line -> again. */
function loopOf(body: AutomationStudioFlowNode[], extra: AutomationStudioFlowDocument["edges"] = []): AutomationStudioFlowDocument {
  const line = body.map((node, index) => edge(index ? body[index - 1]!.id : "again", index ? "success" : "body", node.id));
  return flowOf([START, AGAIN, ...body, END], [edge("start", "success", "again"), ...line, edge(body.at(-1)!.id, "success", "again"), edge("again", "done", "end"), ...extra]);
}

describe("t1131 N3: a row the run made by itself is nothing a pass got from anywhere", () => {
  const add: AutomationStudioFlowNode = { id: "sum", definitionId: "builtin.math.add", parameterValues: { offset: 1_000 } };
  const numberOnly: Array<[string, AutomationStudioFlowDocument]> = [
    ["the pass number", loopOf([write({ n: bound("again.pass") })])],
    ["the pass number under its bare name", loopOf([write({ n: bound("pass") })])],
    ["the pass number beside a constant", loopOf([write({ n: bound("again.pass"), title: "always" })])],
    ["a sum over the pass number", loopOf([add, write({ n: bound("sum.result") })], [edge("again", "pass", "sum", "left"), edge("again", "pass", "sum", "right")])],
    ["a random number", loopOf([{ id: "dice", definitionId: "builtin.random.number", parameterValues: { min: 0, max: 1_000_000 } }, write({ n: bound("dice.value") })])],
    ["a variable the pass number was written to", loopOf([{ id: "keep", definitionId: "builtin.data.set-variable", parameterValues: { name: "count" } }, { id: "take", definitionId: "builtin.data.get-variable", parameterValues: { name: "count" } }, write({ n: bound("take.value") })], [edge("again", "pass", "keep", "value")])],
    ["the pass number, in a loop that also asks a host for nothing it uses", loopOf([hostStep("idle"), write({ n: bound("again.pass") })])]
  ];

  it.each(numberOnly)("a Repeat with no number of passes that writes only %s ends as one storing the same row again does", async (_name, flow) => {
    const trace = await runAutomationStudioGraph(flow, host());
    expect(trace.failure).toMatchObject({ code: "repeat.no_progress" });
    // Three passes in a row got nothing from anywhere, so the fourth is not begun.
    expect(passes(trace)).toBe(3);
    // Every pass did write its row: none was refused, it only counted for nothing.
    expect(wrote(trace)).toBe(3);
  }, 60_000);

  it("the control: the same loop writing one constant row ends the same way", async () => {
    const trace = await runAutomationStudioGraph(loopOf([write({ n: 1 })]), host());
    expect(trace.failure).toMatchObject({ code: "repeat.no_progress" });
    expect(passes(trace)).toBe(3);
  }, 60_000);

  it("a bare cycle that writes its own count ends at the steps a run may take without progress", async () => {
    const keep: AutomationStudioFlowNode = { id: "keep", definitionId: "builtin.data.set-variable", parameterValues: { name: "count" } };
    const take: AutomationStudioFlowNode = { id: "take", definitionId: "builtin.data.get-variable", parameterValues: { name: "count", defaultValue: 0 } };
    const next: AutomationStudioFlowNode = { id: "sum", definitionId: "builtin.math.add", parameterValues: { offset: 1 } };
    const flow = flowOf([START, take, next, keep, write({ n: bound("sum.result") })], [edge("start", "success", "take"), edge("take", "success", "sum"), edge("take", "value", "sum", "left"), edge("take", "value", "sum", "right"), edge("sum", "success", "keep"), edge("sum", "result", "keep", "value"), edge("keep", "success", "write"), edge("write", "success", "take")]);
    const trace = await runAutomationStudioGraph(flow, host());
    expect(trace.status).toBe("failed");
    expect(trace.message).toMatch(/^The run made no progress for 250 steps in a row, /u);
    expect(trace.attempts.length).toBeLessThan(5 + 250 + 1);
  }, 60_000);

  it("beside a value a host gave once, the pass number still makes nothing new: the given part is what is weighed", async () => {
    const trace = await runAutomationStudioGraph(loopOf([hostStep("read"), write({ n: bound("again.pass"), title: bound("read.title") })]), host(() => "the same"));
    expect(trace.failure).toMatchObject({ code: "repeat.no_progress" });
    // Pass 1 stored what the host gave; the next three stored that again under a new number.
    expect(passes(trace)).toBe(4);
  }, 60_000);

  it("a row holding something new a host gave is progress, for as many passes as the host gives it", async () => {
    const trace = await runAutomationStudioGraph(loopOf([hostStep("read"), write({ n: bound("again.pass"), title: bound("read.title") })], [edge("read", "ended", "end")]), host((reads) => `title ${reads}`, 40));
    expect(trace.status).toBe("succeeded");
    expect(wrote(trace)).toBe(40);
  }, 60_000);

  it("rows a host's answer is written into whole are weighed as they were stored", async () => {
    const whole: AutomationStudioFlowNode = { id: "write", definitionId: "builtin.data.write-records", parameterValues: { recordOutput, records: bound("read.rows") } };
    const rows = (reads: number): JsonValue[] => [{ n: reads, title: `title ${reads}` }];
    const stop = new AbortController();
    let reads = 0;
    const trace = await runAutomationStudioGraph(loopOf([hostStep("read"), whole], [edge("read", "ended", "end")]), {
      delay: async () => undefined,
      signal: stop.signal,
      nativeNodeExecutor: async ({ node: { definitionId } }) => {
        if (definitionId !== "test.step") return undefined;
        reads += 1;
        if (reads > STOPPED_AFTER) stop.abort();
        return { result: { status: "success", route: reads > 40 ? "ended" : "success", outputs: { rows: rows(reads) } } };
      }
    });
    expect(trace.status).toBe("succeeded");
    expect(wrote(trace)).toBe(40);
  }, 60_000);

  it("a number of passes its author wrote is still taken as asked for", async () => {
    const flow = loopOf([write({ n: bound("again.pass") })]);
    const counted = { ...flow, nodes: flow.nodes.map((node) => (node.id === "again" ? { ...node, parameterValues: { most: 25 } } : node)) };
    const trace = await runAutomationStudioGraph(counted, host());
    expect(trace.status).toBe("succeeded");
    expect(wrote(trace)).toBe(25);
  }, 60_000);
});
