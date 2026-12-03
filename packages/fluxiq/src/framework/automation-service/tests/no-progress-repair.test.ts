// The engine's three no-progress guards -- a do-while whose passes stand still, the page sending the run back to one step,
// a handler routing back to one checkpoint -- each tolerate three goes ("if it keeps looping back to the same step and not
// progressing ENOUGH TIMES, it should count as failed", user, 2026-10-02) and then fail the step. Each failure is an answer the
// attempt carries on from: the saved Flow's run came to a failing step, which the attempt repairs
// (`../service/answer-first/attempt/flow-stage.ts`, `run_flow_then_repair`), never a stop and never an ending (t1131).

import { describe, expect, it } from "vitest";
import type { AutomationStudioFlowDocument } from "../../../engine/automation/tests/fixture-contracts.ts";
import type { AutomationStudioFlowNode } from "../../../flows/executable/graph/index.ts";
import { runAutomationStudioGraph, type AutomationStudioGraphExecutionOptions, type AutomationStudioGraphExecutionTrace } from "../../../engine/automation/index.ts";
import { closer, fact, line, page, pageOptions, press } from "../../../engine/automation/lifecycle-run/tests/wiring-fixtures.ts";
import { checkpoint, framedRun } from "../executor/lifecycle-run/tests/recovery-paths-fixtures.ts";
import { automationStudioAnswerFirstFlowRunStepsRan } from "../service/answer-first/flow-run/index.ts";

type StepsRan = Parameters<typeof automationStudioAnswerFirstFlowRunStepsRan>[0];
type Graph = Pick<AutomationStudioFlowDocument, "nodes" | "edges">;

/** What the attempt reads of a saved Flow's run that came to `trace`: each of `steps` a node of the graph the draft wrote. */
function readByTheAttempt(graph: Graph, steps: readonly string[], trace: AutomationStudioGraphExecutionTrace) {
  return automationStudioAnswerFirstFlowRunStepsRan({
    buildPlan: { plan: { subflows: [{ key: "primary", nodes: steps.map((key) => ({ key, definitionId: "library.step" })) }] } },
    locator: { paths: {}, nodes: Object.fromEntries(steps.map((_, index) => [`0.${index}`, { step: "library.step", draftStep: index + 1, draftStepId: `d${index + 1}` }])), edges: {}, subflows: {}, rules: {}, lines: [] },
    saved: steps.map((_, index) => ({ id: `d${index + 1}`, position: index + 1 })),
    ended: { reachedEnd: false, trace, graph: { ...graph, nodes: graph.nodes.map((node) => ({ ...node, metadata: { ...node.metadata, bootstrapSymbolicKey: node.id } })) } }
  } as unknown as StepsRan);
}

const edge = (sourceNodeId: string, sourcePortId: string, targetNodeId: string) => ({ id: `${sourceNodeId}.${sourcePortId}.${targetNodeId}`, sourceNodeId, sourcePortId, targetNodeId, targetPortId: "in" });
const act = (id: string, metadata?: AutomationStudioFlowNode["metadata"]): AutomationStudioFlowNode => ({ id, definitionId: "builtin.policy.action", label: id, parameterValues: { outputId: `output.${id}` }, ...(metadata ? { metadata } : {}) });
const flowOf = (nodes: AutomationStudioFlowNode[], edges: AutomationStudioFlowDocument["edges"]): AutomationStudioFlowDocument => ({ schemaVersion: "0.1", flowId: "flow.no-progress", ownerKind: "routine", ownerId: "routine.test", name: "No progress", createdAt: 1, updatedAt: 1, nodes, edges });

describe("a saved Flow that stops making progress goes to repair", () => {
  it("after three passes of a do-while that stood still", async () => {
    const flow = flowOf(
      [{ id: "start", definitionId: "builtin.control.start" }, { id: "again", definitionId: "builtin.control.repeat" }, act("read"), act("onward")],
      [edge("start", "success", "again"), edge("again", "body", "read"), edge("read", "success", "onward"), edge("onward", "success", "again")]
    );
    let snapshots = 0;
    const trace = await runAutomationStudioGraph(flow, {
      effectDispatcher: () => ({ status: "success", route: "success", outputs: { ok: true } }),
      hostRuntime: {
        capabilities: ["state-snapshot", "state-diff"],
        captureStateSnapshot: ({ node }) => {
          if (node.definitionId !== "builtin.policy.action") return { kind: "unavailable", reason: "unsupported_node" };
          snapshots += 1;
          return { stateSnapshotId: `state.${snapshots}`, stateRef: `state.${snapshots}`, capturedAt: snapshots, summary: { view: "same" } };
        },
        inspectStateDiff: () => ({ documentChanged: false, locationChanged: false, added: "", removed: "", addedCount: 0, removedCount: 0 })
      }
    });

    expect(trace.status).toBe("failed");
    expect(trace.attempts.filter((attempt) => attempt.nodeId === "again" && attempt.status === "succeeded")).toHaveLength(3);
    expect(readByTheAttempt(flow, ["read", "onward"], trace)).toMatchObject({ kind: "ran", reachedEnd: false, failing: { code: "repeat.no_progress" } });
  });

  it("t1131 finding 2: after three passes that only came back to states the loop was in", async () => {
    const flow = flowOf(
      [{ id: "start", definitionId: "builtin.control.start" }, { id: "again", definitionId: "builtin.control.repeat" }, act("read"), act("onward")],
      [edge("start", "success", "again"), edge("again", "body", "read"), edge("read", "success", "onward"), edge("onward", "success", "again")]
    );
    let dispatched = 0;
    let captures = 0;
    const trace = await runAutomationStudioGraph(flow, {
      effectDispatcher: () => {
        dispatched += 1;
        return { status: "success", route: "success", outputs: { ok: true } };
      },
      hostRuntime: {
        capabilities: ["state-snapshot"],
        captureStateSnapshot: ({ node }) => {
          if (node.definitionId !== "builtin.policy.action") return { kind: "unavailable", reason: "unsupported_node" };
          captures += 1;
          return { stateSnapshotId: `state.${captures}`, stateRef: `state.${captures}`, capturedAt: captures, summary: { view: `view ${dispatched % 4}` } };
        }
      }
    });

    expect(trace.status).toBe("failed");
    expect(readByTheAttempt(flow, ["read", "onward"], trace)).toMatchObject({ kind: "ran", reachedEnd: false, failing: { code: "repeat.no_progress" } });
  });

  it("t1131 finding 3: after as many steps as a run may take with nothing new in any of them", async () => {
    const flow = flowOf([{ id: "start", definitionId: "builtin.control.start" }, act("read"), act("onward")], [edge("start", "success", "read"), edge("read", "success", "onward"), edge("onward", "success", "read")]);
    const trace = await runAutomationStudioGraph(flow, { effectDispatcher: () => ({ status: "success", route: "success", outputs: { ok: true } }) });

    expect(trace.status).toBe("failed");
    const ran = readByTheAttempt(flow, ["read", "onward"], trace);
    expect(ran).toMatchObject({ kind: "ran", reachedEnd: false });
    expect(ran.kind === "ran" ? ran.failing?.position : undefined).toBeGreaterThan(0);
  });

  it("after the page sent the run back to one step three times with nothing done in between", async () => {
    type Host = NonNullable<AutomationStudioGraphExecutionOptions["hostRuntime"]>;
    const signed = (before: string, after: string) => ({ routeSignatures: { before: { page: before }, after: { page: after } } });
    const flow = flowOf([act("s1", signed("p1", "p2")), act("s2", signed("p2", "p3"))], [edge("s1", "success", "s2")]);
    // The page is always the one s1 starts from, so s2 never finds its control there.
    const host: Host = {
      capabilities: [],
      observeRouteState: () => ({ page: "p1" }),
      signRouteState: (state) => ({ page: String(state.page) }),
      compareRouteSignatures: (recorded, observed) => (recorded.page === observed.page ? { matches: true, closeness: 1 } : { matches: false, closeness: 0 })
    };
    const trace = await runAutomationStudioGraph(flow, {
      startNodeId: "s2",
      delay: async () => undefined,
      hostRuntime: host,
      effectDispatcher: (effect) => (String((effect.payload as { outputId?: unknown } | undefined)?.outputId) === "output.s2"
        ? { status: "failed", route: "failed", outputs: {}, failure: { category: "target_not_found", code: "web.target.not_found", retryable: false, stage: "target_resolution" } }
        : { status: "success", route: "success", outputs: { ok: true } })
    });

    expect(trace.status).toBe("failed");
    expect(trace.attempts.at(-1)?.stateRouting).toMatchObject({ outcome: "guard_stopped", toNodeId: "s1" });
    expect(trace.message).toContain("limit of 3");
    expect(readByTheAttempt(flow, ["s1", "s2"], trace)).toMatchObject({ kind: "ran", reachedEnd: false, failing: { position: 2 } });
  });

  it("after a handler went back to one checkpoint three times with nothing done in between", async () => {
    const back = closer("h.back", { event: "fail", scope: { kind: "nodes", nodeIds: ["s3"] }, when: [fact("cleared")] }, { disposition: "route", checkpointId: "cp.start" }, "Go back");
    const flow = line("graph.main", [checkpoint("s1", "cp.start"), press("s3", "s3", { onFailure: "stop" })], [back]);
    const { trace, invocation } = await framedRun(flow, pageOptions(page({ failing: { s3: { retryable: false } } })));

    expect(trace.status).toBe("failed");
    // The first route back and the three returns the tolerance allows.
    expect(invocation.run.lifecycle.ledger.routesForRun).toBe(4);
    expect(readByTheAttempt(flow, ["s1", "s3"], trace)).toMatchObject({ kind: "ran", reachedEnd: false, failing: { position: 2 } });
  });
});
