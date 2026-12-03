// The progress of one frame of a run (t1131 findings 2 and 3): what moves its
// mark, what gives its steps, and how many passes of a Repeat got nowhere.
import { describe, expect, it } from "vitest";
import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import type { AutomationStudioFlowNode } from "../../../../flows/executable/graph/index.ts";
import type { AutomationStudioNodeAttemptTrace } from "../../index.ts";
import { AutomationStudioFrameProgress } from "../index.ts";

const node = (id: string, definitionId = "builtin.policy.action", parameterValues?: JsonObject): AutomationStudioFlowNode => ({ id, definitionId, ...(parameterValues ? { parameterValues } : {}) });
const edge = (sourceNodeId: string, sourcePortId: string, targetNodeId: string) => ({ id: `${sourceNodeId}.${sourcePortId}.${targetNodeId}`, sourceNodeId, sourcePortId, targetNodeId, targetPortId: "in" });
const read = node("read"), act = node("act"), repeat = node("again", "builtin.control.repeat"), each = node("each", "builtin.control.for-each");
/** each(body) -> again(body) -> read -> act -> again; act.ended -> each; each.done -> act.2 */
const graph = {
  nodes: [each, repeat, read, act],
  edges: [edge("each", "body", "again"), edge("again", "body", "read"), edge("read", "success", "act"), edge("act", "success", "again"), edge("act", "ended", "each")]
};

let made = 0;
function attempt(of: AutomationStudioFlowNode, fields: Partial<AutomationStudioNodeAttemptTrace> = {}): AutomationStudioNodeAttemptTrace {
  made += 1;
  return { attemptId: `${of.id}.${made}`, nodeId: of.id, definitionId: of.definitionId, startedAt: made, finishedAt: made, status: "succeeded", route: "success", inputs: {}, outputs: {}, effects: [], ...fields };
}
const ref = (view: string) => ({ stateSnapshotId: view, stateRef: view, capturedAt: 1, summary: { view } });
const seen = (before: string, after: string) => ({ stateRefs: { beforeAction: ref(before), afterAction: ref(after) } });

function framed(caller?: ConstructorParameters<typeof AutomationStudioFrameProgress>[0]) {
  const progress = new AutomationStudioFrameProgress(caller);
  progress.runs(graph);
  let items: JsonValue[] = [];
  return {
    progress,
    ran: (of: AutomationStudioFlowNode, fields: Partial<AutomationStudioNodeAttemptTrace> = {}) => progress.settled(of, attempt(of, fields), undefined),
    pass: (number = 1) => progress.settled(repeat, attempt(repeat, { route: "body", outputs: { pass: number } }), undefined),
    walk: (list: JsonValue[]) => { items = Object.freeze([...list]) as JsonValue[]; },
    item: (index: number) => progress.settled(each, attempt(each, { route: "body" }), { items, index })
  };
}

describe("t1131 finding 3: what moves the mark the route guards read", () => {
  it("is a node acting for the first time, and nothing skipped, failed or done again", () => {
    const { progress, ran } = framed();
    ran(read);
    expect(progress.mark()).toBe(1);
    ran(read);
    ran(act, { status: "failed", route: "failed" });
    ran(act, { route: "skipped", skipped: { reason: "target_absent", code: "web.target.not_found" } });
    expect(progress.mark()).toBe(1);
  });

  it("is never a pass of a loop by itself", () => {
    const { progress, pass } = framed();
    pass(1);
    const began = progress.mark();
    pass(1);
    pass(2);
    expect(progress.mark()).toBe(began);
  });

  it("is an item a list loop had not reached, and none of those it walks again", () => {
    const { progress, walk, item } = framed();
    walk([{ id: "a" }, { id: "b" }, { id: "b" }]);
    [1, 2, 3].forEach(item);
    const whole = progress.mark();
    // Read again, with what a read mints afresh: the same rows.
    walk([{ id: "a", $handle: 9 }, { id: "b", $handle: 8 }, { id: "b", $handle: 7 }]);
    [1, 2, 3].forEach(item);
    expect(progress.mark()).toBe(whole);
    walk([{ id: "b" }, { id: "c" }]);
    [1, 2].forEach(item);
    expect(progress.mark()).toBe(whole + 1);
  });

  it("is a row the frame had not stored, or a state a Repeat had not been in", () => {
    const { progress, pass, ran } = framed();
    ran(read);
    ran(act);
    pass(1);
    const began = progress.mark();
    ran(read, { outputs: { records: [{ id: 1 }] } });
    expect(progress.mark()).toBeGreaterThan(began);
    const stored = progress.mark();
    ran(read, { outputs: { records: [{ id: 1 }] }, ...seen("a", "a") });
    expect(progress.mark()).toBe(stored);
    ran(act, seen("a", "b"));
    expect(progress.mark()).toBeGreaterThan(stored);
    const reached = progress.mark();
    ran(act, seen("b", "a"));
    expect(progress.mark()).toBe(reached);
  });
});

describe("t1131 finding 2: the passes of a Repeat that got nowhere", () => {
  it("are counted as each next one begins", () => {
    const { pass, ran } = framed();
    const still = Array.from({ length: 5 }, (_, index) => {
      const { stillPasses } = pass(index + 1);
      ran(read, { outputs: { records: [{ id: "same" }] }, ...seen("a", "a") });
      ran(act, seen("a", "a"));
      return stillPasses;
    });
    expect(still).toEqual([0, 0, 1, 2, 3]);
  });

  it("start afresh on an outer list's next item, and go on when the loop is entered again on the same one", () => {
    const { pass, ran, walk, item } = framed();
    const once = (): number => {
      const { stillPasses } = pass(1);
      ran(read, seen("a", "b"));
      return stillPasses;
    };
    walk(["one", "two"]);
    item(1);
    expect([once(), once(), once(), once()]).toEqual([0, 0, 1, 2]);
    item(2);
    expect([once(), once(), once()]).toEqual([0, 0, 1]);
  });

  it("take in what a called child's steps showed", () => {
    const parent = framed();
    const still = Array.from({ length: 3 }, (_, index) => {
      const { stillPasses } = parent.pass(index + 1);
      const child = framed({ progress: parent.progress, nodeId: "act" });
      child.ran(read, { outputs: { records: [{ id: index }] } });
      return [stillPasses, parent.ran(act).moved];
    });
    expect(still).toEqual([[0, true], [0, true], [0, true]]);
    parent.pass(4);
    expect(parent.ran(act).moved).toBe(false);
  });
});

describe("the steps a run may take without progress", () => {
  it("begin again at each item's own steps, and not at a list walked again until the run was sent back", () => {
    const { progress, walk, item, ran } = framed();
    walk([1, 2]);
    expect(item(1).moved).toBe(true);
    expect(ran(read).moved).toBe(true);
    expect(ran(read).moved).toBe(false);
    expect(item(2).moved).toBe(true);
    expect(ran(read).moved).toBe(true);
    walk([1, 2]);
    expect(item(1).moved).toBe(false);
    progress.routed();
    walk([1, 2]);
    expect(item(1).moved).toBe(true);
    expect(ran(read).moved).toBe(true);
  });

  it("are a Repeat's own for a pass only after one that progressed", () => {
    const { pass, ran } = framed();
    expect(pass(1)).toMatchObject({ moved: true, stepsForPass: 50 });
    ran(read, seen("a", "b"));
    expect(pass(2)).toMatchObject({ moved: true, stepsForPass: 50 });
    ran(read, seen("a", "b"));
    expect(pass(3)).toMatchObject({ moved: false, stepsForPass: 0 });
  });
});
