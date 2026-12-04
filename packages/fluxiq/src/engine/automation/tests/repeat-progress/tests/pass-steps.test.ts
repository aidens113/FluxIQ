// The steps a Repeat's author gives one pass are that pass's own (t1131 N1). They
// are counted from the arrival that begins the pass, go back when the pass ends
// or the run leaves the loop, and are never more than a pass may be given,
// whatever number a stored Flow holds. Outside the pass a run has only what its
// progress gave it.
import { describe, expect, it } from "vitest";
import { AUTOMATION_STUDIO_MAX_DECLARED_STEPS_PER_PASS } from "../../../../../components/automation/control-flow/index.ts";
import type { AutomationStudioFlowDocument } from "../../fixture-contracts.ts";
import type { AutomationStudioFlowNode } from "../../../../../flows/executable/graph/index.ts";
import { AUTOMATION_STUDIO_MAX_STEPS_WITHOUT_PROGRESS } from "../../../progress/index.ts";
import { runAutomationStudioGraph, type AutomationStudioGraphExecutionOptions, type AutomationStudioGraphExecutionTrace } from "../../../index.ts";

const edge = (sourceNodeId: string, sourcePortId: string, targetNodeId: string, targetPortId = "in") => ({ id: `${sourceNodeId}.${sourcePortId}.${targetNodeId}.${targetPortId}`, sourceNodeId, sourcePortId, targetNodeId, targetPortId });
const hostStep = (id: string): AutomationStudioFlowNode => ({ id, definitionId: "test.step" });
const START: AutomationStudioFlowNode = { id: "start", definitionId: "builtin.control.start" };
const END: AutomationStudioFlowNode = { id: "end", definitionId: "builtin.control.end" };
const repeat = (parameterValues: NonNullable<AutomationStudioFlowNode["parameterValues"]>): AutomationStudioFlowNode => ({ id: "again", definitionId: "builtin.control.repeat", parameterValues });
const flowOf = (nodes: AutomationStudioFlowNode[], edges: AutomationStudioFlowDocument["edges"]): AutomationStudioFlowDocument => ({ schemaVersion: "0.1", flowId: "flow.pass-steps", ownerKind: "routine", ownerId: "routine.test", name: "Pass steps", createdAt: 1, updatedAt: 1, nodes, edges });

/** The most host steps any run here should need: one that goes past them is stopped, so a run with no end fails its test instead of hanging it. */
const STOPPED_AFTER = 3 * AUTOMATION_STUDIO_MAX_DECLARED_STEPS_PER_PASS;

/** A host that shows no state and stores nothing: `route` says how each step leaves, given how many times it ran. */
function host(route: (id: string, times: number) => string = () => "success"): Partial<AutomationStudioGraphExecutionOptions> {
  const stop = new AbortController();
  const times = new Map<string, number>();
  let total = 0;
  return {
    delay: async () => undefined,
    signal: stop.signal,
    nativeNodeExecutor: async ({ node: { id, definitionId } }) => {
      if (definitionId !== "test.step") return undefined;
      total += 1;
      if (total > STOPPED_AFTER) stop.abort();
      times.set(id, (times.get(id) ?? 0) + 1);
      return { result: { status: "success", route: route(id, times.get(id)!), outputs: { ok: true } } };
    }
  };
}
const ran = (trace: AutomationStudioGraphExecutionTrace, id: string) => trace.attempts.filter((attempt) => attempt.nodeId === id).length;
const noProgress = (steps: number, after: string, at: string) => new RegExp(`^The run made no progress for ${steps} steps in a row, the ones after node ${after} \\(step \\d+ of the run\\), and stopped at node ${at}\\.`, "u");

describe("t1131 N1: the steps a Repeat gives one pass", () => {
  it.each([5_000, Number.MAX_SAFE_INTEGER])("go back when the run leaves the loop: a body that goes round and never returns to its head, given %d", async (steps) => {
    // again.body -> a -> b -> a ...: neither comes back to the head, so both are outside the loop.
    const flow = flowOf([START, repeat({ maxStepsPerIteration: steps }), hostStep("a"), hostStep("b"), END], [edge("start", "success", "again"), edge("again", "body", "a"), edge("a", "success", "b"), edge("b", "success", "a"), edge("again", "done", "end")]);
    const trace = await runAutomationStudioGraph(flow, host());
    expect(trace.status).toBe("failed");
    // start, the head, a and b for the first time, then as many as a run may take without progress.
    expect(trace.attempts).toHaveLength(4 + AUTOMATION_STUDIO_MAX_STEPS_WITHOUT_PROGRESS);
    expect(trace.message).toMatch(noProgress(AUTOMATION_STUDIO_MAX_STEPS_WITHOUT_PROGRESS, "b", "a"));
  }, 120_000);

  it("go back when the loop ends: a cycle after a Repeat of one pass has only what a run may take without progress", async () => {
    const flow = flowOf([START, repeat({ most: 1, maxStepsPerIteration: 5_000 }), hostStep("a"), hostStep("c"), hostStep("d")], [edge("start", "success", "again"), edge("again", "body", "a"), edge("a", "success", "again"), edge("again", "done", "c"), edge("c", "success", "d"), edge("d", "success", "c")]);
    const trace = await runAutomationStudioGraph(flow, host());
    expect(trace.status).toBe("failed");
    // start, the head, a, the head's `done`, c and d for the first time, then the steps without progress.
    expect(trace.attempts).toHaveLength(6 + AUTOMATION_STUDIO_MAX_STEPS_WITHOUT_PROGRESS);
    expect(trace.message).toMatch(noProgress(AUTOMATION_STUDIO_MAX_STEPS_WITHOUT_PROGRESS, "d", "c"));
  }, 120_000);

  it("go back when the pass ends: the next pass, which earned none, does not go round on the last one's", async () => {
    // Pass 1 is a, b and back to the head, and shows nothing. In pass 2, b sends the run round a and b, inside the loop.
    const flow = flowOf([START, repeat({ maxStepsPerIteration: 5_000 }), hostStep("a"), hostStep("b"), END], [edge("start", "success", "again"), edge("again", "body", "a"), edge("a", "success", "b"), edge("b", "success", "again"), edge("b", "round", "a"), edge("again", "done", "end")]);
    const trace = await runAutomationStudioGraph(flow, host((id, times) => (id === "b" && times > 1 ? "round" : "success")));
    expect(trace.status).toBe("failed");
    expect(ran(trace, "again")).toBe(2);
    // start, the head, a, b and pass 2's arrival, where pass 1's steps went back; then as many steps as a run may take with nothing new.
    expect(trace.attempts).toHaveLength(5 + AUTOMATION_STUDIO_MAX_STEPS_WITHOUT_PROGRESS);
    expect(trace.message).toMatch(noProgress(AUTOMATION_STUDIO_MAX_STEPS_WITHOUT_PROGRESS, "again", "[ab]"));
  }, 120_000);

  it.each([Number.MAX_SAFE_INTEGER, AUTOMATION_STUDIO_MAX_DECLARED_STEPS_PER_PASS + 1])("are held to as many as a pass may be given where a stored Flow is read: one pass that goes round inside its loop, given %d", async (steps) => {
    // b can come back to the head and never does: a and b are the pass, and it never ends.
    const flow = flowOf([START, repeat({ maxStepsPerIteration: steps }), hostStep("a"), hostStep("b"), END], [edge("start", "success", "again"), edge("again", "body", "a"), edge("a", "success", "b"), edge("b", "success", "a"), edge("b", "back", "again"), edge("again", "done", "end")]);
    const trace = await runAutomationStudioGraph(flow, host());
    expect(trace.status).toBe("failed");
    // start and the head, then the pass's own steps, counted from its arrival.
    expect(trace.attempts).toHaveLength(2 + AUTOMATION_STUDIO_MAX_DECLARED_STEPS_PER_PASS);
    expect(trace.message).toMatch(noProgress(AUTOMATION_STUDIO_MAX_DECLARED_STEPS_PER_PASS - 2, "b", "[ab]"));
  }, 300_000);

  it("still let a pass that needs them take more steps with nothing new than a run otherwise may", async () => {
    // Each pass goes round a and b 150 times before b sends it back to the head; `most` asks for three such passes.
    const ROUNDS = 150;
    const nodes = (steps?: number) => [START, repeat({ most: 3, ...(steps === undefined ? {} : { maxStepsPerIteration: steps }) }), hostStep("a"), hostStep("b"), END];
    const edges = [edge("start", "success", "again"), edge("again", "body", "a"), edge("a", "success", "b"), edge("b", "round", "a"), edge("b", "success", "again"), edge("again", "done", "end")];
    const leaves = () => host((id, times) => (id === "b" && times % ROUNDS !== 0 ? "round" : "success"));
    const given = await runAutomationStudioGraph(flowOf(nodes(2 * ROUNDS + 10), edges), leaves());
    expect(given.status).toBe("succeeded");
    expect(ran(given, "b")).toBe(3 * ROUNDS);
    // With the fifty a Repeat gives by default, the same pass is cut where a run may go no further without progress.
    const ungiven = await runAutomationStudioGraph(flowOf(nodes(), edges), leaves());
    expect(ungiven.status).toBe("failed");
    expect(ungiven.message).toMatch(/^The run made no progress for 250 steps in a row/u);
  }, 120_000);
  it("are not carried over a park: a run that waits inside a pass carries what its progress gave it", async () => {
    const ask: AutomationStudioFlowNode = { id: "ask", definitionId: "builtin.routine.approval", parameterValues: { prompt: "Go on?", timeoutMs: 60_000, defaultRoute: "rejected" } };
    const flow = flowOf([START, repeat({ maxStepsPerIteration: 5_000 }), ask, END], [edge("start", "success", "again"), edge("again", "body", "ask"), edge("ask", "approved", "again"), edge("ask", "rejected", "end"), edge("again", "done", "end")]);
    const trace = await runAutomationStudioGraph(flow, { now: () => 1_000 });
    expect(trace.status).toBe("waiting");
    expect(trace.parked?.nodeId).toBe("ask");
    // start, the head and the question: the run carries on with the steps a run may take without progress, not the pass's 5,000.
    expect(trace.parked?.carried.stepsTaken).toBe(3);
    expect(trace.parked?.carried.maxSteps).toBeLessThanOrEqual(3 + AUTOMATION_STUDIO_MAX_STEPS_WITHOUT_PROGRESS);
  });
});
