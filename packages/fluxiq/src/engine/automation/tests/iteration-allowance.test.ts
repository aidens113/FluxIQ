// The steps one frame of a run may take (t1131 N1 and N4): what progress gives
// it, the steps a Repeat's pass holds while it is under way and no longer, what
// a parked run carries of them, and the words a run that got nowhere ends with.
import { describe, expect, it } from "vitest";
import { AutomationStudioIterationAllowance } from "../iteration-allowance.ts";

const LEFT = 250;
const unstated = { options: {} };
const moved = { status: "succeeded" as const };
const retried = { attemptNumber: 2, maxAttempts: 4, backoffMs: 0, rung: "retry_node" as const, previousAttemptId: "earlier" };
/** One frame's steps, told each settled attempt in turn: `passes` is the passes then under way that hold steps, and what each was given. */
function frame(began = 0, byProgress = began + LEFT) {
  const allowance = new AutomationStudioIterationAllowance(byProgress, began);
  let maxSteps = byProgress;
  let step = began - 1;
  return {
    allowance,
    run: () => ({ ...unstated, maxSteps, step }),
    settle(nodeId: string, got: { moved?: boolean; passes?: Array<[number, number]>; retry?: boolean } = {}): number {
      step += 1;
      maxSteps = allowance.after({ ...unstated, maxSteps, step }, nodeId, { ...moved, ...(got.retry ? { retry: retried } : {}) }, { moved: got.moved ?? false, passes: new Map(got.passes ?? []) });
      return maxSteps;
    }
  };
}

describe("the steps a run may take", () => {
  it("begin again at each step that got somewhere, and at no other", () => {
    const { settle } = frame();
    expect(settle("start", { moved: true })).toBe(1 + LEFT);
    expect(settle("read")).toBe(1 + LEFT);
    expect(settle("read", { moved: true })).toBe(3 + LEFT);
  });

  it("are a caller's own figure when one is stated, whatever the run does", () => {
    const allowance = new AutomationStudioIterationAllowance(7, 0);
    const stated = { options: { maxSteps: 7 }, maxSteps: 7, step: 3 };
    expect(allowance.after(stated, "read", moved, { moved: true, passes: new Map([[1, 5_000]]) })).toBe(7);
    expect(allowance.carried(stated, 3)).toBe(7);
    expect(allowance.ended(stated, "read")).toBe("Maximum step count exceeded: 7.");
  });

  it("leave a retry out: an attempt a step was allowed is not a step without progress", () => {
    const { settle } = frame();
    settle("start", { moved: true });
    expect(settle("press", { retry: true })).toBe(2 + LEFT);
    expect(settle("press", { retry: true })).toBe(3 + LEFT);
  });
});

describe("t1131 N1: the steps a pass holds", () => {
  it("are counted from the arrival that begins it, and stand only while it is under way", () => {
    const { settle } = frame();
    settle("start", { moved: true });
    // The head's arrival is step 1: the pass may go on to step 2 + 5,000.
    expect(settle("again", { moved: true, passes: [[1, 5_000]] })).toBe(2 + 5_000);
    expect(settle("read", { passes: [[1, 5_000]] })).toBe(2 + 5_000);
    // The pass is over or the loop is left: its steps go back, and the run's steps without progress are counted from here.
    expect(settle("onward")).toBe(4 + LEFT);
    expect(settle("onward")).toBe(4 + LEFT);
  });

  it("are not held against what comes after: a run that leaves a long pass still has a run's steps, and says where they began", () => {
    const { allowance, settle, run } = frame();
    settle("again", { moved: true, passes: [[1, 400]] });
    for (let step = 1; step <= 300; step += 1) settle("read", { passes: [[1, 400]] });
    // Step 301 is the head again, ending the loop: nothing new, and the pass's steps go back.
    expect(settle("again")).toBe(302 + LEFT);
    while (run().step + 1 < run().maxSteps) settle("after");
    expect(allowance.ended(run(), "after")).toBe("The run made no progress for 250 steps in a row, the ones after node again (step 302 of the run), and stopped at node after. A step makes progress when it succeeds for the first time, reaches a list item not reached before, stores a row not stored before, or ends in a state its repeat has not been in.");
  });

  it("are each pass's own: the next pass given steps counts its own from its own arrival", () => {
    const { settle } = frame();
    settle("again", { moved: true, passes: [[1, 400]] });
    for (let step = 1; step < 300; step += 1) settle("read", { passes: [[1, 400]] });
    expect(settle("again", { moved: true, passes: [[2, 400]] })).toBe(301 + 400);
  });

  it("stand beside the steps of a pass around it, which outlast it", () => {
    const { settle } = frame();
    settle("outer", { moved: true, passes: [[1, 2_000]] });
    expect(settle("inner", { moved: true, passes: [[1, 2_000], [2, 3_000]] })).toBe(2 + 3_000);
    expect(settle("read", { passes: [[1, 2_000]] })).toBe(1 + 2_000);
  });

  it("are not carried whole by a parked run, which begins its passes anew: no more of them than a run may take without progress", () => {
    const { allowance, settle, run } = frame();
    settle("start", { moved: true });
    settle("again", { moved: true, passes: [[1, 5_000]] });
    for (let step = 2; step < 1_000; step += 1) settle("read", { passes: [[1, 5_000]] });
    expect(run().maxSteps).toBe(2 + 5_000);
    expect(allowance.carried(run(), 999)).toBe(1_000 + LEFT);
    // With no pass under way a parked run carries exactly what it had.
    const plain = frame();
    plain.settle("start", { moved: true });
    plain.settle("ask");
    expect(plain.allowance.carried(plain.run(), 1)).toBe(plain.run().maxSteps);
  });
});

describe("t1131 N4: the words a run that got nowhere ends with", () => {
  const SAID = " A step makes progress when it succeeds for the first time, reaches a list item not reached before, stores a row not stored before, or ends in a state its repeat has not been in.";

  it("say how many steps in a row got nowhere, which step they came after, and where the run stopped", () => {
    const { allowance, settle, run } = frame();
    settle("start", { moved: true });
    settle("read", { moved: true });
    while (run().step + 1 < run().maxSteps) settle(run().step % 2 ? "onward" : "read");
    expect(allowance.ended(run(), "read")).toBe(`The run made no progress for 250 steps in a row, the ones after node read (step 2 of the run), and stopped at node read.${SAID}`);
  });

  it("count the steps a pass was given, and none of the retries a step was allowed", () => {
    const { allowance, settle, run } = frame();
    settle("again", { moved: true, passes: [[1, 400]] });
    settle("press", { passes: [[1, 400]], retry: true });
    while (run().step + 1 < run().maxSteps) settle("press", { passes: [[1, 400]] });
    expect(allowance.ended(run(), "press")).toBe(`The run made no progress for 400 steps in a row, the ones after node again (step 1 of the run), and stopped at node press.${SAID}`);
  });

  it("say so when no step of the frame got anywhere, from its start or from where it carried on", () => {
    const fresh = frame();
    while (fresh.run().step + 1 < fresh.run().maxSteps) fresh.settle("spin");
    expect(fresh.allowance.ended(fresh.run(), "spin")).toBe(`The run made no progress for 250 steps in a row, its first ones, and stopped at node spin.${SAID}`);
    const carriedOn = frame(40, 60);
    while (carriedOn.run().step + 1 < carriedOn.run().maxSteps) carriedOn.settle("spin");
    expect(carriedOn.allowance.ended(carriedOn.run(), "spin")).toBe(`The run made no progress for 20 steps in a row, the ones from step 41 of the run, where it carried on, and stopped at node spin.${SAID}`);
  });
});
