// The progress of one frame of a run (t1131 findings 2 and 3): what moves its
// mark, what gives its steps, and how many passes of a Repeat got nowhere.
import { describe, expect, it } from "vitest";
import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import type { AutomationStudioFlowNode } from "../../../../flows/executable/graph/index.ts";
import { AUTOMATION_STUDIO_MAX_DECLARED_STEPS_PER_PASS } from "../../../../components/automation/control-flow/index.ts";
import type { AutomationStudioNodeAttemptTrace } from "../../index.ts";
import { AutomationStudioFrameProgress, type AutomationStudioStepProgress } from "../index.ts";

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
/** The steps each pass under way holds, as an attempt's progress says them. */
const given = (progress: AutomationStudioStepProgress): number[] => [...progress.passes.values()];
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
    const first = pass(1);
    expect(first.moved).toBe(true);
    expect(given(first)).toEqual([50]);
    ran(read, seen("a", "b"));
    const second = pass(2);
    expect(second.moved).toBe(true);
    expect(given(second)).toEqual([50]);
    ran(read, seen("a", "b"));
    // The pass before it came back to a state the loop was in: this one is given none, and the last one's are gone.
    const third = pass(3);
    expect(third.moved).toBe(false);
    expect(given(third)).toEqual([]);
  });
});

describe("t1131 N1: the steps a pass of a Repeat holds", () => {
  const stepped = (maxStepsPerIteration: JsonValue) => node("again", "builtin.control.repeat", { maxStepsPerIteration });
  const began = (progress: AutomationStudioFrameProgress, of: AutomationStudioFlowNode, route = "body") => progress.settled(of, attempt(of, { route }), undefined);

  it("are its own: each pass that is given them is another, and the one before it has given its back", () => {
    const { progress, ran } = framed();
    const first = [...began(progress, repeat).passes.keys()];
    ran(read, seen("a", "b"));
    const second = [...began(progress, repeat).passes.keys()];
    expect(first).toHaveLength(1);
    expect(second).toHaveLength(1);
    expect(second).not.toEqual(first);
  });

  it("go back when its loop's head is arrived at again, whatever comes of the arrival", () => {
    for (const fields of [{ route: "done" }, { status: "failed" as const, route: "failed" }]) {
      const { progress } = framed();
      expect(given(began(progress, repeat))).toEqual([50]);
      expect(given(progress.settled(repeat, attempt(repeat, fields), undefined))).toEqual([]);
    }
  });

  it("go back when a step settles outside the loop, and stay while the run is in it", () => {
    const { progress, ran } = framed();
    began(progress, repeat);
    // read and act are the loop's; each is the list loop around it, which no pass of the Repeat runs.
    expect(given(ran(read))).toEqual([50]);
    expect(given(ran(act, { status: "failed", route: "failed" }))).toEqual([50]);
    expect(given(ran(each))).toEqual([]);
    // Back in the loop without its head having been arrived at: no pass holds steps.
    expect(given(ran(read))).toEqual([]);
  });

  it("are as many as its author wrote, and never more than a pass may be given", () => {
    const of = (written: JsonValue) => {
      const progress = new AutomationStudioFrameProgress();
      const head = stepped(written);
      progress.runs({ nodes: [head, read], edges: [edge("again", "body", "read"), edge("read", "success", "again")] });
      return given(began(progress, head));
    };
    expect(of(400)).toEqual([400]);
    expect(of(AUTOMATION_STUDIO_MAX_DECLARED_STEPS_PER_PASS)).toEqual([AUTOMATION_STUDIO_MAX_DECLARED_STEPS_PER_PASS]);
    expect(of(AUTOMATION_STUDIO_MAX_DECLARED_STEPS_PER_PASS + 1)).toEqual([AUTOMATION_STUDIO_MAX_DECLARED_STEPS_PER_PASS]);
    expect(of(Number.MAX_SAFE_INTEGER)).toEqual([AUTOMATION_STUDIO_MAX_DECLARED_STEPS_PER_PASS]);
    expect(of(Number.MAX_VALUE)).toEqual([AUTOMATION_STUDIO_MAX_DECLARED_STEPS_PER_PASS]);
    // What is no number of steps is no declaration: the node's own fifty.
    expect(of("many")).toEqual([50]);
    expect(of(0)).toEqual([50]);
  });
});

describe("t1131 N2: a stored row is its own fields", () => {
  it("is not a new row when read again with what a read mints afresh, for the frame and for a Repeat", () => {
    const { progress, pass, ran } = framed();
    ran(read);
    pass(1);
    ran(read, { outputs: { records: [{ id: 1, $handle: "h1", evidenceRef: "e1" }] } });
    const stored = progress.mark();
    ran(read, { outputs: { records: [{ id: 1, $handle: "h2", evidenceRef: "e2" }] } });
    expect(progress.mark()).toBe(stored);
    ran(read, { outputs: { records: [{ id: 2, $handle: "h2", evidenceRef: "e2" }] } });
    expect(progress.mark()).toBeGreaterThan(stored);
  });

  it("is told apart whole when none of its fields is its own", () => {
    const { progress, pass, ran } = framed();
    ran(read);
    pass(1);
    ran(read, { outputs: { records: [{ handle: "@one" }] } });
    const stored = progress.mark();
    ran(read, { outputs: { records: [{ handle: "@two" }] } });
    expect(progress.mark()).toBeGreaterThan(stored);
  });
});
