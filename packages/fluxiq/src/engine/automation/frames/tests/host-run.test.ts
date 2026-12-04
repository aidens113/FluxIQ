// A run as the host knows it: every attempt is given to the host under its run and invocation, and the host is told
// once when the run has ended, on every way out.
import { describe, expect, it } from "vitest";
import type { AutomationStudioFlowNode } from "../../../../flows/executable/graph/index.ts";
import type { AutomationStudioHostRunScope, AutomationStudioHostRuntimeBoundary } from "../../../../runtime/automation-host/index.ts";
import { runAutomationStudioGraph, type AutomationStudioGraphExecutionOptions } from "../../index.ts";
import type { AutomationStudioFlowDocument } from "../../tests/fixture-contracts.ts";
import { automationStudioCallSubflow, automationStudioRootInvocation, type AutomationStudioSubflowGraph } from "../index.ts";

const act = (id: string): AutomationStudioFlowNode => ({ id, definitionId: "builtin.policy.action", parameterValues: { outputId: `output.${id}` } });
const graph = (flowId: string, nodes: AutomationStudioFlowNode[]): AutomationStudioFlowDocument => ({
  schemaVersion: "0.1", flowId, ownerKind: "routine", ownerId: flowId, name: flowId, createdAt: 1, updatedAt: 1, nodes,
  edges: nodes.slice(1).map((node, index) => ({ id: `e${index}`, sourceNodeId: nodes[index]!.id, sourcePortId: "success", targetNodeId: node.id, targetPortId: "in" }))
});

type Asked = AutomationStudioHostRunScope & { what: string; attemptId: string };

/** A host that writes down what it was asked, and when it was told a run had ended. */
function host(extra: Partial<AutomationStudioHostRuntimeBoundary> = {}) {
  const asked: Asked[] = [];
  const ended: string[] = [];
  let captures = 0;
  const scope = (what: string, input: AutomationStudioHostRunScope & { attemptId: string }) => asked.push({ what, runId: input.runId, invocationId: input.invocationId, attemptId: input.attemptId });
  const hostRuntime: AutomationStudioHostRuntimeBoundary = {
    capabilities: ["state-snapshot", "state-diff"],
    captureStateSnapshot: (input) => {
      scope(input.point, input);
      captures += 1;
      return { stateSnapshotId: `s${captures}`, stateRef: `s${captures}`, capturedAt: 1 };
    },
    inspectStateDiff: (input) => {
      scope("diff", input);
      return { changed: false };
    },
    observeRuntimeRepeat: (input) => {
      scope(`repeat ${input.point}`, input);
      return { kind: "unavailable", reason: "missing" };
    },
    runEnded: ({ runId }) => { ended.push(runId); },
    ...extra
  };
  return { asked, ended, hostRuntime };
}

const options = (hostRuntime: AutomationStudioHostRuntimeBoundary, extra: Partial<AutomationStudioGraphExecutionOptions> = {}): AutomationStudioGraphExecutionOptions => ({
  hostRuntime, retryPolicy: { maxAttempts: 1, backoffMs: [] }, delay: async () => undefined,
  effectDispatcher: () => ({ status: "success", route: "success", outputs: {} }), ...extra
});

describe("a run as the host knows it", () => {
  it("t1131 finding 21: what an attempt asks the host names its run, and two runs of one Flow never share one", async () => {
    const { asked, ended, hostRuntime } = host();
    // A step in a cycle is the one whose repeat is observed; the run leaves the cycle where it is told to stop.
    const straight = graph("flow.one", [act("enter"), act("first"), act("second")]);
    const flow = { ...straight, edges: [...straight.edges, { id: "back", sourceNodeId: "second", sourcePortId: "success", targetNodeId: "first", targetPortId: "in" }] };
    const once = options(hostRuntime, { stopAfterNodeId: "second" });
    await Promise.all([runAutomationStudioGraph(flow, once), runAutomationStudioGraph(flow, once)]);
    const runs = [...new Set(asked.map(({ runId }) => runId))];
    expect(runs).toHaveLength(2);
    expect([...ended].sort()).toEqual([...runs].sort());
    for (const runId of runs) {
      const own = asked.filter((entry) => entry.runId === runId);
      expect([...new Set(own.map(({ what }) => what))].sort()).toEqual(["after_action", "before_action", "diff", "repeat before_action"]);
      expect(new Set(own.map(({ invocationId }) => invocationId)).size).toBe(1);
    }
    // The attempts' own ids are the same in both: only the run tells them apart.
    expect(new Set(asked.map(({ attemptId }) => attemptId))).toEqual(new Set(["enter.attempt.1", "first.attempt.2", "second.attempt.3"]));
  });

  it("t1131 finding 21: the host is told once that a run has ended, whichever way it ended", async () => {
    const ways: Array<[string, Partial<AutomationStudioGraphExecutionOptions>, AutomationStudioFlowDocument?]> = [
      ["finished", {}],
      ["failed", { effectDispatcher: () => ({ status: "failed", route: "failed", outputs: {}, message: "no" }) }],
      ["threw", { effectDispatcher: () => { throw new Error("broke"); } }],
      ["the record hook threw", { hostRuntime: { capabilities: [], captureStateSnapshot: () => { throw new Error("broke"); } } }],
      ["stopped", { signal: AbortSignal.abort() }],
      ["stopped at a node", { stopAfterNodeId: "first" }],
      ["parked", { parking: { open: () => undefined } }, graph("flow.ask", [act("first"), { id: "ask", definitionId: "builtin.routine.approval", parameterValues: { prompt: "Which one?", timeoutMs: 60_000, defaultRoute: "rejected" } }])]
    ];
    for (const [way, extra, flow] of ways) {
      const { ended, hostRuntime } = host();
      const bound = { ...hostRuntime, ...(extra.hostRuntime ?? {}) };
      const trace = await runAutomationStudioGraph(flow ?? graph("flow.way", [act("first"), act("second")]), { ...options(bound), ...extra, hostRuntime: bound });
      if (way === "parked") expect(trace.status).toBe("waiting");
      expect(ended, way).toHaveLength(1);
    }
  });

  it("t1131 finding 21: a run that is stopped while it waits is ended when it leaves, and asks the host nothing after", async () => {
    const { asked, ended, hostRuntime } = host();
    const stop = new AbortController();
    const trace = runAutomationStudioGraph(graph("flow.stop", [act("first"), act("second")]), options(hostRuntime, {
      signal: stop.signal,
      effectDispatcher: async () => {
        stop.abort();
        return { status: "failed", route: "failed", outputs: {}, message: "stopped" };
      }
    }));
    await trace;
    expect(ended).toHaveLength(1);
    const heard = asked.length;
    await Promise.resolve();
    expect(asked).toHaveLength(heard);
  });

  it("t1131 finding 21: a nested invocation is its root run's, and is never ended apart from it", async () => {
    const { asked, ended, hostRuntime } = host();
    const child: AutomationStudioSubflowGraph = { subflowId: "child", graph: graph("graph.child", [act("inner")]), graphRevision: null };
    const flow = graph("graph.root", [act("before"), { id: "call", definitionId: "builtin.control.call-subflow", parameterValues: { subflowId: "child" } }, act("after")]);
    const endedAt: number[] = [];
    const bound = { ...hostRuntime, runEnded: ({ runId }: { runId: string }) => {
      ended.push(runId);
      endedAt.push(asked.length);
    } };
    const trace = await runAutomationStudioGraph(flow, options(bound, { subflowGraphs: { load: async () => child } }));
    expect(trace.status).toBe("succeeded");
    expect(asked.some(({ attemptId }) => attemptId.startsWith("inner"))).toBe(true);
    expect(new Set(asked.map(({ runId }) => runId)).size).toBe(1);
    expect(new Set(asked.map(({ invocationId }) => invocationId)).size).toBe(2);
    expect(ended).toEqual([asked[0]!.runId]);
    expect(endedAt).toEqual([asked.length]);
  });

  it("t1131 finding 21: what a run left running behind it is not captured once the run has ended", async () => {
    const { asked, ended, hostRuntime } = host();
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const root = graph("graph.left", [act("root")]);
    const invocation = automationStudioRootInvocation(root, {}, async (target, childOptions, onExecuted) => await runAutomationStudioGraph(target.graph, childOptions, onExecuted));
    let left: Promise<unknown> = Promise.resolve();
    await runAutomationStudioGraph(root, options(hostRuntime, {
      invocation,
      effectDispatcher: () => {
        // A child nobody waits for, as one whose time ran out is.
        left = automationStudioCallSubflow({
          node: { id: "call", definitionId: "builtin.control.call-subflow", parameterValues: { subflowId: "child" } },
          options: options(hostRuntime, {
            invocation,
            subflowGraphs: { load: async () => ({ subflowId: "child", graph: graph("graph.child", [act("late")]), graphRevision: null }) },
            effectDispatcher: async () => {
              await held;
              return { status: "success", route: "success", outputs: {} };
            }
          })
        });
        return { status: "success", route: "success", outputs: {} };
      }
    }));
    expect(ended).toEqual([invocation.run.runId]);
    const heard = asked.length;
    release();
    await left;
    expect(asked).toHaveLength(heard);
    expect(ended).toHaveLength(1);
  });

  it("t1131 finding 21: a host that cannot let go changes nothing about the run", async () => {
    const { hostRuntime } = host({ runEnded: () => { throw new Error("broke"); } });
    expect((await runAutomationStudioGraph(graph("flow.throws", [act("first")]), options(hostRuntime))).status).toBe("succeeded");
  });
});
