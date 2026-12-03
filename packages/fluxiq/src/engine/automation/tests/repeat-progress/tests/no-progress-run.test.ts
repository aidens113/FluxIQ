// A graph run whose do-while loop makes no progress ends failed at the loop,
// naming the passes, instead of running every pass `most` allows (lane 3,
// `run-mvcvzwk1-c1d869e4`: forty passes of the same rows, about 480 s a trial),
// so the Flow goes to repair. A loop that gets somewhere runs while it does, past
// the old default of 50 and ceiling of 500 passes (t1131), and progress is a row
// the loop had not stored or a state it had not been in, never that something
// moved (t1131 findings 2, 3 and 7).
import { describe, expect, it } from "vitest";
import type { JsonObject, JsonValue } from "../../../../../core/index.ts";
import type { AutomationStudioFlowDocument } from "../../fixture-contracts.ts";
import type { AutomationStudioFlowNode } from "../../../../../flows/executable/graph/index.ts";
import { AUTOMATION_STUDIO_MAX_UNSEEN_PASSES } from "../../../progress/index.ts";
import { runAutomationStudioGraph, type AutomationStudioGraphExecutionOptions, type AutomationStudioGraphExecutionTrace } from "../../../index.ts";

const edge = (sourceNodeId: string, sourcePortId: string, targetNodeId: string, targetPortId = "in") => ({ id: `${sourceNodeId}.${sourcePortId}.${targetNodeId}.${targetPortId}`, sourceNodeId, sourcePortId, targetNodeId, targetPortId });
const hostStep = (id: string): AutomationStudioFlowNode => ({ id, definitionId: "test.step" });
const flowOf = (nodes: AutomationStudioFlowNode[], edges: AutomationStudioFlowDocument["edges"]): AutomationStudioFlowDocument => ({ schemaVersion: "0.1", flowId: "flow.repeat-no-progress", ownerKind: "routine", ownerId: "routine.test", name: "Repeat", createdAt: 1, updatedAt: 1, nodes, edges });

/** start -> repeat -> read -> onward -> repeat; repeat done and onward ended -> end. */
const looped = (most?: number): AutomationStudioFlowDocument => flowOf(
  [{ id: "start", definitionId: "builtin.control.start" }, { id: "again", definitionId: "builtin.control.repeat", ...(most === undefined ? {} : { parameterValues: { most } }) }, hostStep("read"), hostStep("onward"), { id: "end", definitionId: "builtin.control.end" }],
  [edge("start", "success", "again"), edge("again", "body", "read"), edge("read", "success", "onward"), edge("onward", "success", "again"), edge("again", "done", "end"), edge("onward", "ended", "end")]
);

/** What a host step does: the state the target is in after it, the rows it stores, and the way it leaves. */
type Act = { state?: string; rows?: JsonValue[]; route?: string };

/**
 * A target a Flow acts on: `act` answers each dispatch, given the step and how
 * many times it ran. A state is what a capture's summary says; `incarnation`
 * makes every capture's summary differ, as a document's own identity does, and
 * the host states the state's digest beside it. `seen: false` is a host that
 * captures nothing.
 */
function target(act: (id: string, times: number) => Act, host: { seen?: boolean; incarnation?: boolean } = {}): Partial<AutomationStudioGraphExecutionOptions> {
  let state = "start";
  let captures = 0;
  const times = new Map<string, number>();
  const captured = (): { stateSnapshotId: string; stateRef: string; capturedAt: number; summary: JsonObject } => {
    captures += 1;
    const name = `state.${captures}`;
    const ref = { stateSnapshotId: name, stateRef: name, capturedAt: captures, summary: { view: state, ...(host.incarnation ? { captured: captures } : {}) } };
    return host.incarnation ? Object.assign(ref, { stateDigest: `digest of ${state}` }) : ref;
  };
  return {
    delay: async () => undefined,
    nativeNodeExecutor: async ({ node: { id, definitionId } }) => {
      if (definitionId !== "test.step") return undefined;
      times.set(id, (times.get(id) ?? 0) + 1);
      const done = act(id, times.get(id)!);
      state = done.state ?? state;
      return { result: { status: "success", route: done.route ?? "success", outputs: { ok: true, ...(done.rows ? { records: done.rows } : {}) } } };
    },
    ...(host.seen === false ? {} : { hostRuntime: { capabilities: ["state-snapshot"], captureStateSnapshot: ({ node }) => (node.definitionId === "test.step" ? captured() : { kind: "unavailable", reason: "unsupported_node" }) } })
  };
}
const passes = (trace: AutomationStudioGraphExecutionTrace, id = "again") => trace.attempts.filter((attempt) => attempt.nodeId === id && attempt.route === "body").length;
const SAME: JsonValue[] = [{ title: "First" }, { title: "Second" }];

describe("t1131 finding 2: a graph run whose loop makes no progress", () => {
  it("ends failed at the loop's head before pass 4, with repeat.no_progress, when every pass stored nothing and left everything as it was", async () => {
    const trace = await runAutomationStudioGraph(looped(40), target(() => ({})));
    const heads = trace.attempts.filter((attempt) => attempt.nodeId === "again");
    expect(trace.status).toBe("failed");
    expect(trace.failure).toMatchObject({ code: "repeat.no_progress", retryable: false });
    expect(heads.map((attempt) => attempt.status)).toEqual(["succeeded", "succeeded", "succeeded", "failed"]);
    expect(heads.at(-1)!.failure!.actual).toContain("Passes 1 to 3 of this repeat stored no new rows and showed nothing this repeat had not already seen");
    expect(trace.attempts.at(-1)!.nodeId).toBe("again");
    expect(trace.message).toContain("stopped before pass 4");
  });

  it("ends when each pass loads the same thing again: a new capture of a state it was in is not a new state", async () => {
    const trace = await runAutomationStudioGraph(looped(), target((id) => (id === "read" ? { rows: SAME, state: "list" } : { state: "list" }), { incarnation: true }));
    expect(trace.failure).toMatchObject({ code: "repeat.no_progress" });
    expect(passes(trace)).toBe(4);
  });

  it("ends when the passes take turns between states they were in", async () => {
    const trace = await runAutomationStudioGraph(looped(), target((id, times) => (id === "onward" ? { state: `view ${times % 3}` } : { rows: SAME })));
    expect(trace.failure).toMatchObject({ code: "repeat.no_progress" });
    // Passes 1 to 3 reach each state once; the next three come back to them.
    expect(passes(trace)).toBe(6);
  });

  it("ends when nothing can be seen of its passes", async () => {
    const trace = await runAutomationStudioGraph(looped(), target(() => ({}), { seen: false }));
    expect(trace.failure).toMatchObject({ code: "repeat.no_progress" });
    expect(passes(trace)).toBe(3);
  });

  it("runs every pass an author's number asks for where nothing can be seen, and no unlimited number of them", async () => {
    const asked = await runAutomationStudioGraph(looped(400), target(() => ({}), { seen: false }));
    expect(asked.status).toBe("succeeded");
    expect(passes(asked)).toBe(400);
    const endless = await runAutomationStudioGraph(looped(Number.MAX_SAFE_INTEGER), target(() => ({}), { seen: false }));
    expect(endless.failure).toMatchObject({ code: "repeat.no_progress" });
    expect(passes(endless)).toBe(AUTOMATION_STUDIO_MAX_UNSEEN_PASSES + 3);
  }, 60_000);
});

describe("a loop that gets somewhere runs whole", () => {
  it("while each pass reaches a state it was not in, past 500 passes, then fails once three passes in a row did not", async () => {
    const trace = await runAutomationStudioGraph(looped(), target((id, times) => (id === "onward" ? { state: `page ${Math.min(times, 600)}` } : { rows: SAME })));
    const heads = trace.attempts.filter((attempt) => attempt.nodeId === "again");
    expect(heads).toHaveLength(604);
    expect(heads.at(-1)!.failure!.actual).toContain("Passes 601 to 603");
  }, 60_000);

  it("on one place that keeps storing new rows, and its last step ends it", async () => {
    const trace = await runAutomationStudioGraph(looped(), target((id, times) => (id === "read" ? { rows: [...SAME, { title: `Row ${times}` }] } : times === 700 ? { route: "ended" } : {})));
    expect(trace.status).toBe("succeeded");
    expect(passes(trace)).toBe(700);
  }, 60_000);

  it("where the host shows no state at all but every pass stores a new row", async () => {
    const trace = await runAutomationStudioGraph(looped(), target((id, times) => (id === "read" ? { rows: [{ title: `Row ${times}` }] } : times === 300 ? { route: "ended" } : {}), { seen: false }));
    expect(trace.status).toBe("succeeded");
    expect(passes(trace)).toBe(300);
  }, 60_000);

  it("past pages that added no new row, since each was a state it was not in", async () => {
    const trace = await runAutomationStudioGraph(looped(), target((id, times) => (id === "onward" ? { state: `page ${times}`, ...(times === 120 ? { route: "ended" } : {}) } : { rows: times % 10 ? SAME : [{ title: `Row ${times}` }] })));
    expect(trace.status).toBe("succeeded");
    expect(passes(trace)).toBe(120);
  }, 60_000);

  it("with a list walked inside each of its passes, whatever the list's length", async () => {
    // again -> read (a list of 90) -> each -> act -> each; each done -> onward -> again
    const nested = flowOf(
      [{ id: "start", definitionId: "builtin.control.start" }, { id: "again", definitionId: "builtin.control.repeat" }, hostStep("read"), { id: "each", definitionId: "builtin.control.for-each" }, hostStep("act"), hostStep("onward"), { id: "end", definitionId: "builtin.control.end" }],
      [edge("start", "success", "again"), edge("again", "body", "read"), edge("read", "success", "each"), edge("read", "records", "each", "items"), edge("each", "body", "act"), edge("act", "success", "each"), edge("each", "done", "onward"), edge("onward", "success", "again"), edge("onward", "ended", "end")]
    );
    const trace = await runAutomationStudioGraph(nested, target((id, times) => (id === "read" ? { rows: Array.from({ length: 90 }, (_, row) => ({ title: `Page ${times} row ${row}` })) } : id === "onward" && times === 8 ? { route: "ended" } : {}), { seen: false }));
    expect(trace.status).toBe("succeeded");
    expect(trace.attempts.filter((attempt) => attempt.nodeId === "act")).toHaveLength(720);
  }, 60_000);

  it("whatever the retries its steps take: an attempt a step was allowed is not a step without progress", async () => {
    // Three steps that each take all 101 attempts a step may have: over 300 attempts a pass, and nothing new until its last.
    const slow = ["one", "two", "three"].map((id): AutomationStudioFlowNode => ({ id, definitionId: "test.slow", parameterValues: { retry: { maxAttempts: 101, backoffMs: 0 } } }));
    const long = flowOf(
      [{ id: "start", definitionId: "builtin.control.start" }, { id: "again", definitionId: "builtin.control.repeat" }, ...slow, hostStep("onward"), { id: "end", definitionId: "builtin.control.end" }],
      [edge("start", "success", "again"), edge("again", "body", "one"), edge("one", "success", "two"), edge("two", "success", "three"), edge("three", "success", "onward"), edge("onward", "success", "again"), edge("onward", "ended", "end")]
    );
    const options = target((_, times) => ({ rows: [{ title: `Page ${times}` }], ...(times === 3 ? { route: "ended" } : {}) }), { seen: false });
    const host = options.nativeNodeExecutor!;
    let calls = 0;
    const trace = await runAutomationStudioGraph(long, {
      ...options,
      nativeNodeExecutor: async (request) => {
        if (request.node.definitionId !== "test.slow") return await host(request);
        calls += 1;
        return { result: calls % 101 === 0 ? { status: "success", route: "success", outputs: {} } : { status: "failed", route: "failed", outputs: {}, failure: { category: "target_not_found", code: "test.not_yet", retryable: true, stage: "target_resolution", effect: "unacted" } } };
      }
    });
    expect(trace.status).toBe("succeeded");
    expect(passes(trace)).toBe(3);
    expect(calls).toBe(3 * 3 * 101);
  }, 60_000);
});

describe("t1131 finding 3: a loop inside a cycle", () => {
  /** start -> turn (Loop, always on) -> again -> onward, which leaves the loop at once -> turn. */
  const cycle = flowOf(
    [{ id: "start", definitionId: "builtin.control.start" }, { id: "on", definitionId: "builtin.data.constant", parameterValues: { value: true } }, { id: "turn", definitionId: "builtin.control.loop" }, { id: "again", definitionId: "builtin.control.repeat" }, hostStep("onward"), { id: "end", definitionId: "builtin.control.end" }],
    [edge("start", "success", "on"), edge("on", "success", "turn"), edge("on", "value", "turn", "condition"), edge("turn", "body", "again"), edge("again", "body", "onward"), edge("onward", "success", "again"), edge("onward", "ended", "turn"), edge("turn", "done", "end")]
  );

  it("is one loop however often it is entered: passes that got nowhere add up across its entries", async () => {
    const trace = await runAutomationStudioGraph(cycle, target(() => ({ route: "ended" })));
    expect(trace.failure).toMatchObject({ code: "repeat.no_progress" });
    expect(passes(trace)).toBe(3);
  });

  it("counts the passes an author's number asks for over every entry, so no cycle of them goes on for ever", async () => {
    const unseen = { ...cycle, nodes: cycle.nodes.map((node) => (node.id === "again" ? { ...node, parameterValues: { most: 1_000_000 } } : node)) };
    const trace = await runAutomationStudioGraph(unseen, target(() => ({ route: "ended" }), { seen: false }));
    expect(trace.status).toBe("failed");
    expect(passes(trace)).toBe(AUTOMATION_STUDIO_MAX_UNSEEN_PASSES + 3);
  }, 60_000);

  it("runs on while each entry gets somewhere", async () => {
    const trace = await runAutomationStudioGraph(cycle, target((_, times) => ({ state: `page ${Math.min(times, 400)}`, route: "ended" })));
    expect(trace.failure).toMatchObject({ code: "repeat.no_progress" });
    expect(passes(trace)).toBe(403);
  }, 60_000);
});

describe("t1131 finding 7: a long loop", () => {
  it("weighs each pass once, so 2,000 passes of 20 rows each end in good time", async () => {
    const trace = await runAutomationStudioGraph(looped(), target((id, times) => (id === "read" ? { rows: Array.from({ length: 20 }, (_, row) => ({ id: `${times}.${row}`, title: "A row" })) } : times === 2_000 ? { route: "ended" } : {}), { seen: false }));
    expect(trace.status).toBe("succeeded");
    expect(passes(trace)).toBe(2_000);
  }, 60_000);
});
