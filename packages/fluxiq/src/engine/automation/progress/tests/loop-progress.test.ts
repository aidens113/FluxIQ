// What one loop's progress is (t1131 findings 2, 3 and 7): a row it had not
// stored, or a state it had not been in.
import { describe, expect, it } from "vitest";
import type { JsonValue } from "../../../../core/index.ts";
import { AUTOMATION_STUDIO_MAX_UNSEEN_PASSES, AutomationStudioLoopProgress, automationStudioProgressDigest, automationStudioStateDigest } from "../index.ts";

const ROWS: JsonValue[] = [{ title: "First" }, { title: "Second" }];

/** Runs `passes` passes of one step each and answers the count of passes without progress after each. */
function passes(loop: AutomationStudioLoopProgress, count: number, step: (pass: number) => Parameters<AutomationStudioLoopProgress["step"]>[0], bounded = false): number[] {
  return Array.from({ length: count }, (_, index) => {
    loop.begin();
    loop.step(step(index + 1));
    return loop.end(bounded);
  });
}

describe("t1131 finding 2: what a pass's progress is", () => {
  it("is a row no earlier pass stored, whatever the order its fields are in", () => {
    const loop = new AutomationStudioLoopProgress();
    expect(passes(loop, 3, (pass) => ({ rows: [{ id: pass, title: "x" }] }))).toEqual([0, 0, 0]);
    expect(passes(loop, 2, () => ({ rows: [{ title: "x", id: 2 }] }))).toEqual([1, 2]);
  });

  it("is a state the loop had not been in, and not the one it began in", () => {
    const loop = new AutomationStudioLoopProgress();
    expect(passes(loop, 1, () => ({ before: "a", after: "a" }))).toEqual([1]);
    expect(passes(loop, 1, () => ({ before: "a", after: "b" }))).toEqual([0]);
  });

  it("is not a state the loop comes back to: the same one again, two taking turns, or several going round", () => {
    expect(passes(new AutomationStudioLoopProgress(), 4, () => ({ before: "a", after: "a" }))).toEqual([1, 2, 3, 4]);
    expect(passes(new AutomationStudioLoopProgress(), 5, (pass) => ({ before: pass % 2 ? "a" : "b", after: pass % 2 ? "b" : "a" }))).toEqual([0, 1, 2, 3, 4]);
    expect(passes(new AutomationStudioLoopProgress(), 8, (pass) => ({ before: `s${pass % 5}`, after: `s${(pass + 1) % 5}` })).slice(-4)).toEqual([1, 2, 3, 4]);
  });

  it("is not a pass nothing could be seen of, unless its author gave the loop a number of passes", () => {
    expect(passes(new AutomationStudioLoopProgress(), 3, () => ({}))).toEqual([1, 2, 3]);
    expect(passes(new AutomationStudioLoopProgress(), 3, () => ({}), true)).toEqual([0, 0, 0]);
    expect(passes(new AutomationStudioLoopProgress(), 3, () => ({ unchanged: true }), true)).toEqual([1, 2, 3]);
  });

  it("is not a pass nothing could be seen of past as many as an author's number may ask for", () => {
    const still = passes(new AutomationStudioLoopProgress(), AUTOMATION_STUDIO_MAX_UNSEEN_PASSES + 3, () => ({}), true);
    expect(still.slice(0, -3).every((count) => count === 0)).toBe(true);
    expect(still.slice(-3)).toEqual([1, 2, 3]);
  });

  it("is not a row read again with what a read mints afresh, while a row whose own fields differ still is (t1131 N2)", () => {
    const loop = new AutomationStudioLoopProgress();
    expect(passes(loop, 4, (pass) => ({ rows: [{ title: "First", $handle: `h${pass}`, evidenceRef: `e${pass}` }] }))).toEqual([0, 1, 2, 3]);
    expect(passes(loop, 2, (pass) => ({ rows: [{ title: `Other ${pass}`, $handle: "h" }] }))).toEqual([0, 0]);
    // A row none of whose fields is its own is told apart whole.
    expect(passes(new AutomationStudioLoopProgress(), 3, (pass) => ({ rows: [{ handle: `@${pass}` }] }))).toEqual([0, 0, 0]);
  });

  it("starts its count again after a pass that progressed", () => {
    const loop = new AutomationStudioLoopProgress();
    expect(passes(loop, 3, () => ({ rows: ROWS }))).toEqual([0, 1, 2]);
    expect(passes(loop, 1, () => ({ rows: [{ title: "Third" }] }))).toEqual([0]);
  });
});

describe("t1131 finding 3: a loop entered again", () => {
  it("goes on with what it had seen and with its count", () => {
    const loop = new AutomationStudioLoopProgress();
    // Each entry is one pass, left by its last step: the pass ends as the next entry begins.
    const entered = Array.from({ length: 5 }, () => {
      const still = loop.end(false);
      loop.begin();
      loop.step({ rows: ROWS, before: "a", after: "b" });
      return still;
    });
    expect(entered).toEqual([0, 0, 1, 2, 3]);
    expect(loop.earnedNext()).toBe(false);
  });
});

describe("t1131 finding 7: the cost of a pass", () => {
  it("is what the pass did, however many passes came before it", () => {
    const loop = new AutomationStudioLoopProgress();
    const took = (from: number): number => {
      const startedAt = performance.now();
      passes(loop, 500, (pass) => ({ rows: Array.from({ length: 20 }, (_, row) => ({ id: `${from + pass}.${row}`, title: "A row" })) }));
      return performance.now() - startedAt;
    };
    const first = took(0);
    for (let round = 1; round < 9; round += 1) took(round * 500);
    const last = took(4_500);
    // Generous, for a busy machine: work that grew with the passes before would be many times over.
    expect(last).toBeLessThan(Math.max(250, first * 8));
  }, 60_000);
});

describe("the digest of a value", () => {
  it("is of its whole content, at any depth, whatever the order of its fields", () => {
    const deep = (innermost: JsonValue): JsonValue => {
      let value = innermost;
      for (let depth = 0; depth < 50_000; depth += 1) value = depth % 2 ? [value] : { next: value };
      return value;
    };
    expect(automationStudioProgressDigest(deep("a"))).toBe(automationStudioProgressDigest(deep("a")));
    expect(automationStudioProgressDigest(deep("a"))).not.toBe(automationStudioProgressDigest(deep("b")));
    expect(automationStudioProgressDigest({ a: [1, 2], b: null })).toBe(automationStudioProgressDigest({ b: null, a: [1, 2] }));
    const apart: JsonValue[] = [[1, 2], [[1], 2], [1, [2]], ["1", 2], ["1,2"], {}, [], "", null, { a: 1 }, { a: "1" }];
    expect(new Set(apart.map((value) => automationStudioProgressDigest(value))).size).toBe(apart.length);
  });
});

describe("the digest of a captured state", () => {
  it("is the host's own when it states one, and the summary's otherwise", () => {
    const stated = { summary: { view: "page", captured: 1 }, stateDigest: "state-1" };
    expect(automationStudioStateDigest(stated)).toBe("state-1");
    expect(automationStudioStateDigest({ ...stated, summary: { view: "page", captured: 2 } })).toBe("state-1");
    expect(automationStudioStateDigest({ summary: { view: "page", captured: 1 } })).toBe(automationStudioStateDigest({ summary: { captured: 1, view: "page" } }));
    expect(automationStudioStateDigest({ summary: { view: "page" } })).not.toBe(automationStudioStateDigest({ summary: { view: "other" } }));
  });

  it("is nothing for a state nobody saw", () => {
    expect(automationStudioStateDigest(undefined)).toBeUndefined();
    expect(automationStudioStateDigest({})).toBeUndefined();
  });
});
