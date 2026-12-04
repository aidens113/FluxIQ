// Whether a Flow an attempt left is proven is the memory's word: its best's where the steps are its best's, and otherwise the attempt's own whole run's.
import { describe, expect, it } from "vitest";
import { automationStudioAnswerFirstKeptProven, type AutomationStudioAnswerFirstSavedFlow } from "../index.ts";

const flow = (stepsDigest: string, provenWhole: boolean): AutomationStudioAnswerFirstSavedFlow => ({ attemptId: "attempt.1", flowId: "flow.1", steps: [], stepsDigest, label: "confirmed", provenWhole, savedAtMs: 1, spend: { calls: 0, usd: 0 } });

describe("whether the Flow an attempt left is proven", () => {
  it("is the best's word where the attempt left the best's steps, though its own run proved nothing", () => {
    expect(automationStudioAnswerFirstKeptProven({ best: flow("a", true), latest: flow("a", false) })).toBe(true);
    expect(automationStudioAnswerFirstKeptProven({ best: flow("a", false), latest: flow("a", false) })).toBe(false);
  });

  it("is the attempt's own run's word for steps that are not the best's", () => {
    expect(automationStudioAnswerFirstKeptProven({ best: flow("a", true), latest: flow("b", false) })).toBe(false);
    expect(automationStudioAnswerFirstKeptProven({ best: flow("a", false), latest: flow("b", true) })).toBe(true);
    expect(automationStudioAnswerFirstKeptProven({ latest: flow("b", true) })).toBe(true);
  });

  it("is no where no attempt left anything", () => {
    expect(automationStudioAnswerFirstKeptProven({ best: flow("a", true) })).toBe(false);
  });
});
