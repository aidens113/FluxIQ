// Repeat-policy resolution and repeat-guard enforcement across modes, thresholds,
// permission-refusal invariants, same-view action repeats, and repeatable actions.
import { describe, expect, it } from "vitest";
import {
  repeatPolicyAllowSameViewActionRepeatSetting,
  repeatPolicyExactRepeatLimitSetting,
  repeatPolicyModeSetting,
  repeatPolicyNearRepeatAtSetting,
  repeatPolicyNoProgressWindowSetting,
  repeatPolicyRefusalsBeforeChangeSetting,
  repeatPolicySameActAtSetting,
  repeatPolicySameSuccessAtSetting,
  repeatPolicySingleCycleAtSetting
} from "@fluxiq/contracts/settings";
import {
  automationStudioLlmEvidenceRepeatGuard,
  resolveAutomationStudioLlmRepeatPolicy,
  type AutomationStudioLlmEvidenceCallOutcome
} from "../index.ts";

const makeCall = (over: Partial<AutomationStudioLlmEvidenceCallOutcome> = {}): AutomationStudioLlmEvidenceCallOutcome => ({
  callId: "c1",
  toolId: "core.run_node",
  input: { node: "kiosk.tap", parameters: { target: "n1" } },
  stateBefore: "v1",
  stateAfter: "v1",
  effect: "mutate",
  proposes: true,
  effectApplied: false,
  refused: true,
  resultCode: "kiosk.tap.failed",
  ...over
});

describe("resolveAutomationStudioLlmRepeatPolicy", () => {
  it("resolves strict, relaxed, and off presets and applies explicit overrides", () => {
    expect(resolveAutomationStudioLlmRepeatPolicy()).toEqual({
      mode: "strict",
      exactRepeatLimit: 1,
      nearRepeatAt: 2,
      sameSuccessAt: 3,
      sameActAt: 2,
      singleCycleAt: 3,
      noProgressWindow: 12,
      refusalsBeforeChange: 3,
      allowSameViewActionRepeat: false
    });
    expect(resolveAutomationStudioLlmRepeatPolicy({ mode: "relaxed" })).toEqual({
      mode: "relaxed",
      exactRepeatLimit: 3,
      nearRepeatAt: 6,
      sameSuccessAt: 8,
      sameActAt: 6,
      singleCycleAt: 6,
      noProgressWindow: 24,
      refusalsBeforeChange: 6,
      allowSameViewActionRepeat: true
    });
    expect(resolveAutomationStudioLlmRepeatPolicy({ mode: "off" })).toEqual({
      mode: "off",
      exactRepeatLimit: 0,
      nearRepeatAt: 0,
      sameSuccessAt: 0,
      sameActAt: 0,
      singleCycleAt: 0,
      noProgressWindow: 0,
      refusalsBeforeChange: 0,
      allowSameViewActionRepeat: true
    });
    expect(resolveAutomationStudioLlmRepeatPolicy({ mode: "relaxed", exactRepeatLimit: 5, allowSameViewActionRepeat: false })).toMatchObject({
      mode: "relaxed",
      exactRepeatLimit: 5,
      nearRepeatAt: 6,
      allowSameViewActionRepeat: false
    });
  });

  it("matches @fluxiq/contracts/settings defaults and falls back defensively on invalid inputs", () => {
    expect(resolveAutomationStudioLlmRepeatPolicy()).toEqual({
      mode: repeatPolicyModeSetting.default,
      exactRepeatLimit: repeatPolicyExactRepeatLimitSetting.default,
      nearRepeatAt: repeatPolicyNearRepeatAtSetting.default,
      sameSuccessAt: repeatPolicySameSuccessAtSetting.default,
      sameActAt: repeatPolicySameActAtSetting.default,
      singleCycleAt: repeatPolicySingleCycleAtSetting.default,
      noProgressWindow: repeatPolicyNoProgressWindowSetting.default,
      refusalsBeforeChange: repeatPolicyRefusalsBeforeChangeSetting.default,
      allowSameViewActionRepeat: repeatPolicyAllowSameViewActionRepeatSetting.default
    });
    expect(resolveAutomationStudioLlmRepeatPolicy({
      mode: "unknown" as unknown as "strict",
      exactRepeatLimit: Number.NaN,
      nearRepeatAt: Number.POSITIVE_INFINITY,
      sameSuccessAt: -1,
      sameActAt: 2.5,
      singleCycleAt: Number.NEGATIVE_INFINITY,
      noProgressWindow: -10,
      refusalsBeforeChange: 1.1,
      allowSameViewActionRepeat: "yes" as unknown as boolean
    })).toEqual(resolveAutomationStudioLlmRepeatPolicy({ mode: "strict" }));
  });
});

describe("repeat-guard policy enforcement", () => {
  it("blocks after exactRepeatLimit consecutive non-progress or failure recordings and resets on progress", () => {
    const guard = automationStudioLlmEvidenceRepeatGuard({ policy: { mode: "relaxed", exactRepeatLimit: 3 } });
    const input = makeCall().input;
    guard.recorded(makeCall({ callId: "c1" }));
    expect(guard.blocks("core.run_node", input)).toBeUndefined();
    guard.recorded(makeCall({ callId: "c2" }));
    expect(guard.blocks("core.run_node", input)).toBeUndefined();
    guard.recorded(makeCall({ callId: "c3" }));
    expect(guard.blocks("core.run_node", input)).toMatchObject({ callId: "c3", outcome: "failed" });

    // A call that makes progress on that key resets the consecutive counter.
    guard.recorded(makeCall({ callId: "c4", stateBefore: "v1", stateAfter: "v2", effectApplied: true, refused: false, resultCode: "kiosk.tap.done" }));
    expect(guard.blocks("core.run_node", input, "v1")).toBeUndefined();
    guard.recorded(makeCall({ callId: "c5", stateBefore: "v1", stateAfter: "v1" }));
    expect(guard.blocks("core.run_node", input, "v1")).toBeUndefined();
  });

  it("disables non-permission blocks in off mode or with exactRepeatLimit: 0, including amendmentBlocks", () => {
    for (const policy of [{ mode: "off" as const }, { mode: "strict" as const, exactRepeatLimit: 0 }]) {
      const guard = automationStudioLlmEvidenceRepeatGuard({ policy });
      guard.recorded(makeCall({ callId: "c1" }));
      guard.recorded(makeCall({ callId: "c2" }));
      expect(guard.blocks("core.run_node", makeCall().input)).toBeUndefined();
      guard.amended({ signature: "sig-1", draft: "d1", changed: false, callId: "r1", resultCode: "kiosk.tap.done" });
      expect(guard.amendmentBlocks("sig-1", "d1")).toBeUndefined();
    }
  });

  it("ALWAYS blocks permission-refused calls even in off mode or with exactRepeatLimit: 0", () => {
    for (const policy of [{ mode: "off" as const }, { mode: "strict" as const, exactRepeatLimit: 0 }, { mode: "relaxed" as const }]) {
      const guard = automationStudioLlmEvidenceRepeatGuard({ policy });
      guard.recorded(makeCall({ callId: "c-perm", resultCode: "kiosk.permission_required", resultReason: "declined" }));
      expect(guard.blocks("core.run_node", makeCall().input), JSON.stringify(policy)).toEqual({
        callId: "c-perm",
        outcome: "failed",
        resultCode: "kiosk.permission_required",
        resultReason: "declined"
      });
    }
  });

  it("allowSameViewActionRepeat allows non-refused non-explicitly-lasting mutating calls on changed_nothing and same_result", () => {
    const guard = automationStudioLlmEvidenceRepeatGuard({ policy: { mode: "strict", allowSameViewActionRepeat: true } });
    const tap = makeCall({ callId: "c1", effectApplied: true, refused: false, resultCode: "kiosk.tap.done" });
    guard.recorded(tap);
    expect(guard.blocks("core.run_node", tap.input)).toBeUndefined();

    // Same-result repeat (v1 -> v2 twice) is also allowed for non-explicitly-lasting mutating calls.
    const move = makeCall({ callId: "m1", input: { node: "kiosk.step" }, stateBefore: "v1", stateAfter: "v2", effectApplied: true, refused: false, resultCode: "kiosk.step.done" });
    guard.recorded(move);
    guard.seen("v1");
    guard.recorded({ ...move, callId: "m2" });
    guard.seen("v1");
    expect(guard.blocks("core.run_node", move.input)).toBeUndefined();

    // Explicitly lasting calls still block on changed_nothing.
    const lasting = makeCall({ callId: "l1", input: { node: "kiosk.send" }, effectApplied: true, refused: false, explicitLasting: true, resultCode: "kiosk.send.done" });
    guard.recorded(lasting);
    expect(guard.blocks("core.run_node", lasting.input)).toMatchObject({ callId: "l1", outcome: "changed_nothing" });

    // Refused calls still block.
    const failed = makeCall({ callId: "f1", input: { node: "kiosk.fail" }, effectApplied: false, refused: true, resultCode: "kiosk.fail.rejected" });
    guard.recorded(failed);
    expect(guard.blocks("core.run_node", failed.input)).toMatchObject({ callId: "f1", outcome: "failed" });
  });

  it("exempts repeatable non-refused calls from changed_nothing/same_result even in strict mode, while still blocking explicit failures", () => {
    const guard = automationStudioLlmEvidenceRepeatGuard({
      policy: { mode: "strict" },
      isRepeatable: (toolId, input) => toolId === "core.run_node" && input.node === "kiosk.nudge"
    });
    const nudgeInput = { node: "kiosk.nudge", parameters: { target: "n1" } };
    guard.recorded(makeCall({ callId: "n1", input: nudgeInput, effectApplied: true, refused: false, resultCode: "kiosk.nudge.done" }));
    expect(guard.blocks("core.run_node", nudgeInput)).toBeUndefined();

    // Explicit call.repeatable also exempts non-refused changed_nothing and same_result.
    const pulseInput = { node: "kiosk.pulse", parameters: { target: "n2" } };
    guard.recorded(makeCall({ callId: "p1", input: pulseInput, stateBefore: "v1", stateAfter: "v2", effectApplied: true, refused: false, repeatable: true, resultCode: "kiosk.pulse.done" }));
    guard.seen("v1");
    guard.recorded(makeCall({ callId: "p2", input: pulseInput, stateBefore: "v1", stateAfter: "v2", effectApplied: true, refused: false, repeatable: true, resultCode: "kiosk.pulse.done" }));
    guard.seen("v1");
    expect(guard.blocks("core.run_node", pulseInput)).toBeUndefined();

    // Explicit failure on a repeatable action still blocks normally.
    guard.recorded(makeCall({ callId: "n-fail", input: nudgeInput, stateBefore: "v1", stateAfter: "v1", effectApplied: false, refused: true, resultCode: "kiosk.nudge.rejected" }));
    expect(guard.blocks("core.run_node", nudgeInput, "v1")).toMatchObject({ callId: "n-fail", outcome: "failed" });
  });

  it("never blocks repeatable observe/data calls as same_answer or counts them as search looks, while still blocking permission_required", () => {
    const readInput = { node: "kiosk.read_status", parameters: {} };
    const guard = automationStudioLlmEvidenceRepeatGuard({
      policy: { mode: "strict" },
      isRepeatable: (toolId, input) => toolId === "core.run_node" && input.node === "kiosk.read_status"
    });
    for (let i = 1; i <= 6; i += 1) {
      guard.recorded(makeCall({
        callId: `r${i}`,
        input: readInput,
        effect: "observe",
        proposes: false,
        effectApplied: false,
        refused: false,
        resultCode: "kiosk.read_status.done",
        answer: JSON.stringify({ status: "idle" })
      }));
      expect(guard.blocks("core.run_node", readInput, "v1")).toBeUndefined();
    }
    expect(guard.looks()).toHaveLength(0);

    // Permission refusal on a repeatable action ALWAYS blocks under off, exactRepeatLimit: 0, and allowSameViewActionRepeat: true.
    for (const policy of [
      { mode: "off" as const },
      { mode: "strict" as const, exactRepeatLimit: 0 },
      { mode: "strict" as const, allowSameViewActionRepeat: true }
    ]) {
      const permGuard = automationStudioLlmEvidenceRepeatGuard({
        policy,
        isRepeatable: () => true
      });
      permGuard.recorded(makeCall({
        callId: "p-rep",
        input: readInput,
        repeatable: true,
        resultCode: "kiosk.permission_required",
        resultReason: "declined"
      }));
      expect(permGuard.blocks("core.run_node", readInput, "v1"), JSON.stringify(policy)).toMatchObject({
        callId: "p-rep",
        outcome: "failed",
        resultCode: "kiosk.permission_required"
      });
    }
  });
});
