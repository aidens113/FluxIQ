// @fluxiq-test-group real-sql
// A FluxNode whose one act sets a state that may already hold (t1130). A lending library's hold shelf stands in for any
// control a press flips, such as a Save that reads Saved once pressed; it is none of the Lab's scenarios. The run that
// explores presses it by hand, and the domain says what the press flipped, so the Flow it saves states the state the
// press keeps (`ensureState`). Its replay on a library where the shelf already holds the loans is not pressed: the
// domain answers `skipped: "already_in_state"`. The state the task asks for holds, so that replay is the task's result,
// confirmed by the developer's check, and no model is asked (`../../../../answer-first/completion/states-held.ts`). A
// domain that says the state held when it does not gives the check nothing true to confirm: that replay does not end
// achieved. Without a check it is the judge's, until a run that pressed was judged; and where nothing checks at all, a
// state shown is never the result by itself.

import type { FluxNodeSpecInput } from "@fluxiq/contracts/fluxnode";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { JsonObject } from "../../../../../../../core/index.ts";
import { complete, READ_LOANS, runNode, toolCall } from "../../../../answer-first/tests/fake-library.ts";
import { HOLD_SHELF, LOANS_OUTPUT } from "../../../../answer-first/tests/fake-library-engine.ts";
import { holdLane } from "./hold-lane.ts";

vi.setConfig({ testTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

const NAME = "library.keep-on-hold";

type Lane = Awaited<ReturnType<typeof holdLane>>;

/** An action-only FluxNode: keep the loans on the hold shelf, checked by the developer's own check and never judged. */
function keepOnHoldSpec(over: Partial<FluxNodeSpecInput> = {}): FluxNodeSpecInput {
  return { name: NAME, runtime: "library", goal: "Keep my loans on the hold shelf.", start: "library://account", scope: { acts: ["change"] }, hasCheck: true, options: { judge: "off" }, ...over };
}

const HOLD = runNode("hold", HOLD_SHELF, { target: { handle: "t1" }, control: "Keep on hold" }, ["modify_existing"], { add: true });

/** The decisions of the run that explores: no data to process, one press of the shelf's switch, then complete. */
const EXPLORE: readonly JsonObject[] = [
  toolCall("declare.result-processing", "core.set_result_processing", { process: null, why: "The task keeps loans on a shelf; it asks for no data." }),
  HOLD,
  complete("Put the loans on the hold shelf.")
];

/** The same task with a table to return: the press, the read, its processing, then complete. */
const EXPLORE_WITH_ROWS: readonly JsonObject[] = [
  HOLD,
  runNode("read", READ_LOANS, { recordOutput: LOANS_OUTPUT }, [], { add: true }),
  toolCall("declare.result-processing", "core.set_result_processing", { process: { columns: ["title", "due"] }, why: "The task asks for each loan's title and due date." }),
  complete("Put the loans on the hold shelf and listed them.")
];

/** Explores the task on a library whose shelf is off: the press lands, and the Flow is saved. */
async function explored(lane: Lane, spec = keepOnHoldSpec(), script = EXPLORE) {
  const first = await lane.run({ spec, inputs: {} }, script);
  expect(first.result, JSON.stringify(first.result)).toMatchObject({ status: "achieved", path: "explored" });
  expect(lane.target.library.onHold).toBe(true);
  return first;
}

const replay = (lane: Lane) => lane.run({ name: NAME, inputs: {} });

/** The domain misreads its switch: it says the shelf is on whatever it holds, and presses nothing. */
function misread(lane: Lane): void {
  lane.target.over = ({ nodeId }) => (nodeId === HOLD_SHELF ? { status: "success", route: "success", outputs: { success: true, result: { skipped: "already_in_state" } } } : undefined);
}

const pressesByEngine = (lane: Lane) => lane.target.presses.filter((press) => press.node === HOLD_SHELF).length;

describe("a replay whose one act's state already holds", () => {
  it("ends with its result, confirmed by the check, and asks no model", async () => {
    const lane = await holdLane(cleanups);
    await explored(lane);
    const replayed = await replay(lane);
    expect(pressesByEngine(lane)).toBe(0);
    expect(lane.target.library.onHold).toBe(true);
    // The developer's check is asked about the replay, not passed over as having nothing to check.
    expect(replayed.checks, JSON.stringify({ result: replayed.result, asked: replayed.asked.length })).toEqual([true]);
    expect(replayed.asked).toEqual([]);
    expect(replayed.result).toMatchObject({ status: "achieved", path: "replayed", cost: { calls: 0 } });
    console.info("t1130 already-done replay", JSON.stringify({ status: replayed.result.status, path: replayed.result.path, modelCalls: replayed.result.cost.calls }));
  });

  it("does not end achieved where the domain says the state held and it does not", async () => {
    const lane = await holdLane(cleanups);
    await explored(lane);
    // Someone took the loans off the shelf, and the domain misreads its switch: the press is not made, and nothing holds.
    lane.target.library.onHold = false;
    misread(lane);
    const replayed = await replay(lane);
    expect(lane.target.library.onHold).toBe(false);
    // The check is asked, as over any result, and says no: the skipped press is never the result by itself.
    expect(replayed.checks[0]).toBe(false);
    expect(replayed.checks).not.toContain(true);
    expect(replayed.result.status).not.toBe("achieved");
    console.info("t1130 misread replay", JSON.stringify({ status: replayed.result.status, checks: replayed.checks, modelCalls: replayed.result.cost.calls }));
  });

  it("returns the rows it read with the act already done, and asks no model", async () => {
    const lane = await holdLane(cleanups);
    const outputs: FluxNodeSpecInput["outputs"] = { type: "object", properties: { loans: { type: "array", minItems: 1, items: { type: "object", properties: { title: { type: "string" }, due: { type: "string", format: "date" } }, required: ["title", "due"], additionalProperties: false } } }, required: ["loans"], additionalProperties: false };
    await explored(lane, keepOnHoldSpec({ goal: "Keep my loans on the hold shelf, then list all loans with title and due.", outputs }), EXPLORE_WITH_ROWS);
    const replayed = await replay(lane);
    expect(pressesByEngine(lane)).toBe(0);
    expect(replayed.checks).toEqual([true]);
    expect(replayed.asked).toEqual([]);
    expect(replayed.result).toMatchObject({ status: "achieved", path: "replayed", cost: { calls: 0 }, outputs: { loans: lane.target.library.loans } });

    // The act already done and nothing left to list: an empty table is not the one the spec declares, whatever the shelf shows.
    lane.target.library.loans = [];
    const emptied = await replay(lane);
    expect(emptied.result.status).not.toBe("achieved");
  });

  it("proves nothing of the Flow, so nothing of it is applied until a run that presses passes", async () => {
    const lane = await holdLane(cleanups);
    await explored(lane);
    expect((await replay(lane)).result.status).toBe("achieved");
    expect(await lane.kept(NAME)).toMatchObject({ provenWhole: false, applied: false });
    lane.target.library.onHold = false;
    expect((await replay(lane)).result.status).toBe("achieved");
    expect(pressesByEngine(lane)).toBe(1);
    expect(await lane.kept(NAME)).toMatchObject({ provenWhole: true, applied: true });
  });
});

describe("with no check of the developer's", () => {
  it("is judged until a run that pressed was judged, and then stands on its record with no model call", async () => {
    const lane = await holdLane(cleanups);
    const first = await explored(lane, keepOnHoldSpec({ hasCheck: false, options: { judge: "auto" } }));
    expect(first.judged).toBe(1);
    // Already so, and no whole run of this Flow is behind it: the judge decides, each time.
    for (let time = 0; time < 2; time += 1) {
      const unproven = await replay(lane);
      expect(unproven.result).toMatchObject({ status: "achieved", path: "replayed" });
      expect({ asked: unproven.asked.length, judged: unproven.judged }).toEqual({ asked: 1, judged: 1 });
      expect(await lane.kept(NAME)).toMatchObject({ provenWhole: false, label: "confirmed" });
    }
    // The shelf is off again: the Flow presses it, and that whole run is judged.
    lane.target.library.onHold = false;
    const pressed = await replay(lane);
    expect(pressed.result).toMatchObject({ status: "achieved", path: "replayed" });
    expect(pressesByEngine(lane)).toBe(1);
    expect({ asked: pressed.asked.length, judged: pressed.judged }).toEqual({ asked: 1, judged: 1 });
    expect(await lane.kept(NAME)).toMatchObject({ provenWhole: true, label: "confirmed" });
    // Already so, and the Flow is proven: the result, with no model call, each time after.
    for (let time = 0; time < 2; time += 1) {
      const proven = await replay(lane);
      expect(proven.result).toMatchObject({ status: "achieved", path: "replayed", cost: { calls: 0 } });
      expect(proven.asked).toEqual([]);
      expect(pressesByEngine(lane)).toBe(1);
    }
  });

  it("is never taken with the judge off as well, whether the domain reads the state right or wrong", async () => {
    for (const wrong of [false, true]) {
      const lane = await holdLane(cleanups);
      await explored(lane, keepOnHoldSpec({ hasCheck: false }));
      if (wrong) {
        lane.target.library.onHold = false;
        misread(lane);
      }
      const replayed = await replay(lane);
      // Nothing checks, so the state shown is not taken for granted: the attempt goes on to its model, which here only looks.
      expect(replayed.asked.length).toBeGreaterThan(0);
      expect(replayed.judged).toBe(0);
      expect(replayed.result.status).not.toBe("achieved");
    }
  });
});
