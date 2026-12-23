// Loop-detection detector and watch behaviour under repeatPolicy presets, explicit
// thresholds, 0-disabled rules, off mode, and repeatable actions.
import { describe, expect, it } from "vitest";
import {
  automationStudioLlmLoopAttemptRecord,
  automationStudioLlmLoopDetector,
  automationStudioLlmLoopWatch,
  type AutomationStudioLlmLoopCall
} from "../index.ts";

const call = (index: number, over: Partial<AutomationStudioLlmLoopCall> = {}): AutomationStudioLlmLoopCall => ({
  callId: `c${index}`,
  toolId: "core.run_node",
  input: { node: "kiosk.tap", parameters: { target: "n1" } },
  effect: "mutate",
  effectApplied: false,
  refused: true,
  stateBefore: "v1",
  stateAfter: "v1",
  answer: "same",
  ...over
});

describe("loop-detection repeat policy thresholds and modes", () => {
  it("applies custom nearRepeatAt, sameSuccessAt, sameActAt, singleCycleAt, and noProgressWindow thresholds", () => {
    const nearDet = automationStudioLlmLoopDetector({
      record: automationStudioLlmLoopAttemptRecord(),
      policy: { nearRepeatAt: 4, noProgressWindow: 0, singleCycleAt: 0 }
    });
    expect(nearDet.ran(call(1)).finding).toBeUndefined();
    expect(nearDet.ran(call(2)).finding).toBeUndefined();
    expect(nearDet.ran(call(3)).finding).toBeUndefined();
    expect(nearDet.ran(call(4)).finding?.pattern).toBe("near_repeat");

    const successDet = automationStudioLlmLoopDetector({
      record: automationStudioLlmLoopAttemptRecord(),
      policy: { sameSuccessAt: 4, nearRepeatAt: 0, noProgressWindow: 0, singleCycleAt: 0 }
    });
    for (const i of [1, 2, 3]) {
      expect(successDet.ran(call(i, { effectApplied: true, refused: false, stateBefore: `v${i}`, stateAfter: `v${i + 1}`, resultCode: "kiosk.tap.done" })).finding).toBeUndefined();
    }
    expect(successDet.ran(call(4, { effectApplied: true, refused: false, stateBefore: "v4", stateAfter: "v5", resultCode: "kiosk.tap.done" })).finding?.succeeded).toBe(true);

    const actDet = automationStudioLlmLoopDetector({
      record: automationStudioLlmLoopAttemptRecord(),
      policy: { sameActAt: 4, sameSuccessAt: 0, nearRepeatAt: 0, noProgressWindow: 0, singleCycleAt: 0 }
    });
    for (const i of [1, 2, 3]) {
      expect(actDet.ran(call(i, { lasting: true, effectApplied: true, refused: false, stateBefore: `v${i}`, stateAfter: `v${i + 1}` })).finding).toBeUndefined();
    }
    expect(actDet.ran(call(4, { lasting: true, effectApplied: true, refused: false, stateBefore: "v4", stateAfter: "v5" })).finding?.pattern).toBe("same_act");

    const cycleDet = automationStudioLlmLoopDetector({
      record: automationStudioLlmLoopAttemptRecord(),
      policy: { singleCycleAt: 4, nearRepeatAt: 0, noProgressWindow: 0 }
    });
    // Establish states so subsequent transitions are non-progress toggles.
    cycleDet.ran(call(0, { stateBefore: "v1", stateAfter: "v2", effectApplied: true, refused: false, input: { node: "kiosk.seed" } }));
    for (const [i, from, to] of [[1, "v2", "v1"], [2, "v1", "v2"], [3, "v2", "v1"]] as const) {
      expect(cycleDet.ran(call(i, { stateBefore: from, stateAfter: to, effectApplied: false, refused: true })).finding).toBeUndefined();
    }
    expect(cycleDet.ran(call(4, { stateBefore: "v1", stateAfter: "v2", effectApplied: false, refused: true })).finding?.pattern).toBe("cycle");

    const winDet = automationStudioLlmLoopDetector({
      record: automationStudioLlmLoopAttemptRecord(),
      policy: { noProgressWindow: 3, nearRepeatAt: 0, singleCycleAt: 0 }
    });
    expect(winDet.ran(call(1, { input: { node: "kiosk.a" } })).finding).toBeUndefined();
    expect(winDet.ran(call(2, { input: { node: "kiosk.b" } })).finding).toBeUndefined();
    expect(winDet.ran(call(3, { input: { node: "kiosk.c" } })).finding?.pattern).toBe("no_progress");
  });

  it("disables individual rules when set to 0", () => {
    const det = automationStudioLlmLoopDetector({
      record: automationStudioLlmLoopAttemptRecord(),
      policy: {
        mode: "strict",
        nearRepeatAt: 0,
        sameSuccessAt: 0,
        sameActAt: 0,
        singleCycleAt: 0,
        noProgressWindow: 0
      }
    });
    for (let i = 1; i <= 15; i += 1) {
      expect(det.ran(call(i)).finding).toBeUndefined();
      expect(det.ran(call(i + 100, { lasting: true, effectApplied: true, refused: false, stateBefore: `s${i}`, stateAfter: `s${i + 1}` })).finding).toBeUndefined();
    }
  });

  it("disables steering, refusals, and signals in off mode and respects refusalsBeforeChange", () => {
    const offWatch = automationStudioLlmLoopWatch({ policy: { mode: "off" }, refuseActs: true });
    for (let i = 1; i <= 10; i += 1) {
      expect(offWatch.ran(call(i))).toBeUndefined();
      expect(offWatch.guardRefused("core.run_node", call(i).input, undefined, "v1")).toBeUndefined();
      expect(offWatch.check("core.run_node", call(i).input, undefined, "v1")).toBeUndefined();
      expect(offWatch.due()).toBeUndefined();
    }
    expect(offWatch.tally()).toMatchObject({ steered: 0, refused: 0, changeApproach: 0 });

    const customWatch = automationStudioLlmLoopWatch({ policy: { refusalsBeforeChange: 5 } });
    // First 2 runs steer; next 4 strikes stay below 5; 5th strike triggers change_approach.
    expect(customWatch.ran(call(1))).toBeUndefined();
    expect(customWatch.ran(call(2))?.pattern).toBe("near_repeat");
    expect(customWatch.ran(call(3))?.pattern).toBe("near_repeat");
    for (let strike = 1; strike <= 4; strike += 1) {
      expect(customWatch.check("core.run_node", call(strike).input, undefined, "v1")?.pattern).toBe("near_repeat");
      expect(customWatch.due()).toBeUndefined();
    }
    expect(customWatch.check("core.run_node", call(9).input, undefined, "v1")?.pattern).toBe("near_repeat");
    expect(customWatch.due()?.kind).toBe("change_approach");

    const disabledSignalWatch = automationStudioLlmLoopWatch({ policy: { refusalsBeforeChange: 0 } });
    disabledSignalWatch.ran(call(1));
    disabledSignalWatch.ran(call(2));
    disabledSignalWatch.ran(call(3));
    for (let strike = 1; strike <= 6; strike += 1) {
      disabledSignalWatch.check("core.run_node", call(strike).input, undefined, "v1");
      expect(disabledSignalWatch.due()).toBeUndefined();
    }
  });

  it("skips same_act, same_success, near_repeat, cycle, and no_progress for repeatable non-refused calls, while catching explicit failures", () => {
    const det = automationStudioLlmLoopDetector({
      record: automationStudioLlmLoopAttemptRecord(),
      isRepeatable: (toolId, input) => toolId === "core.run_node" && input.node === "kiosk.nudge"
    });
    for (let i = 1; i <= 15; i += 1) {
      const outcome = det.ran(call(i, {
        input: { node: "kiosk.nudge", parameters: { target: "n1" } },
        lasting: true,
        effectApplied: true,
        refused: false,
        stateBefore: "v1",
        stateAfter: "v1",
        resultCode: "kiosk.nudge.done"
      }));
      expect(outcome.finding).toBeUndefined();
    }

    // Explicit failure on the same repeatable action is still caught by near_repeat.
    expect(det.ran(call(20, { input: { node: "kiosk.nudge", parameters: { target: "n1" } }, effectApplied: false, refused: true })).finding).toBeUndefined();
    expect(det.ran(call(21, { input: { node: "kiosk.nudge", parameters: { target: "n1" } }, effectApplied: false, refused: true })).finding?.pattern).toBe("near_repeat");

    // Unapplied mutation (effect: "mutate", effectApplied: false, even with refused: false) is also caught by detector and watch.
    const unappliedDet = automationStudioLlmLoopDetector({
      record: automationStudioLlmLoopAttemptRecord(),
      isRepeatable: () => true
    });
    const unappliedWatch = automationStudioLlmLoopWatch({ isRepeatable: () => true });
    const unapplied1 = call(30, { input: { node: "kiosk.nudge", parameters: { target: "n2" } }, effect: "mutate", effectApplied: false, refused: false, repeatable: true });
    const unapplied2 = call(31, { input: { node: "kiosk.nudge", parameters: { target: "n2" } }, effect: "mutate", effectApplied: false, refused: false, repeatable: true });
    expect(unappliedDet.ran(unapplied1).finding).toBeUndefined();
    expect(unappliedDet.ran(unapplied2).finding?.pattern).toBe("near_repeat");
    expect(unappliedWatch.ran(unapplied1)).toBeUndefined();
    expect(unappliedWatch.ran(unapplied2)?.pattern).toBe("near_repeat");
  });
});
