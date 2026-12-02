// A press that took an offer is never made optional (t1125): not by the test, and not as an interruption, imported
// steps included. The instruction says so, so the model does not expect the test to skip such a step.
import { describe, expect, it } from "vitest";
import {
  automationStudioFlowDraftDryRunFeedback,
  automationStudioFlowDraftDryRunVerdict,
  automationStudioFlowDraftInterruptionStepIds,
  automationStudioFlowDraftStepAnsweredInterruption,
  type AutomationStudioFlowDraftStep
} from "../index.ts";

const step = (position: number, over: Partial<AutomationStudioFlowDraftStep> = {}): AutomationStudioFlowDraftStep => ({
  position,
  id: `d${position}`,
  iteration: position,
  actionId: "web.output.dom-click",
  input: { node: "web.output.dom-click", parameters: {} },
  ranWith: { node: "web.output.dom-click", parameters: { target: `#s${position}` } },
  effect: "mutate",
  effectApplied: true,
  disposition: "kept",
  proposes: true,
  ...over
});

describe("a step whose press took an offer", () => {
  it("is never made optional, and the dry run says so beside the one case that is", () => {
    const verdict = automationStudioFlowDraftDryRunVerdict({ attempt: 1, reset: "ok", outcomes: [
      { step: 1, actionId: "node.click", status: "unreproducible" }
    ] });
    const instruction = String(automationStudioFlowDraftDryRunFeedback(verdict).instruction);
    expect(instruction).toContain("is made optional by the test itself");
    expect(instruction).toContain("never made optional");
    expect(instruction).toContain("took an offer");
  });

  it("is never an interruption, even when the step also says it is one (an imported step)", () => {
    const imported = step(3, { interruption: true, tookOffer: true });
    expect(automationStudioFlowDraftStepAnsweredInterruption(imported)).toBe(false);
    expect([...automationStudioFlowDraftInterruptionStepIds([step(2), imported])]).toEqual([]);
  });

  it("leaves an ordinary interruption as it was", () => {
    expect(automationStudioFlowDraftStepAnsweredInterruption(step(3, { interruption: true }))).toBe(true);
  });
});
