import { describe, expect, it } from "vitest";
import type { NormalizedTimeline } from "../../../../../runtime/recording/normalization/index.ts";
import { createStateActionCorrelations } from "../index.ts";

// The state around a recorded action is evidence: every valuable value before it and every
// delta in its window is kept, never the first twelve of each (t1131).
describe("the state correlated with a recorded action", () => {
  it("keeps every value before the action and every delta after it, past the twelve of each once kept", () => {
    const values = Object.fromEntries(Array.from({ length: 20 }, (_, index) => [`field.label${index}`, { value: `before ${index}`, type: "string" }]));
    const checkpoint = { id: "c1", type: "state_checkpoint", monotonicOffsetMs: 5, state: { namespaces: { ns: { values } } } };
    const action = { id: "a1", type: "action", monotonicOffsetMs: 10 };
    const deltas = Array.from({ length: 20 }, (_, index) => ({
      id: `d${index}`,
      type: "state_delta",
      monotonicOffsetMs: 11 + index,
      deltas: [{ namespace: "ns", path: `field.label${index}`, change: "changed", previous: { value: `before ${index}`, type: "string" }, current: { value: `after ${index}`, type: "string" } }]
    }));
    const timeline = { recordingId: "r", normalizedTimelineId: "n", timeline: [checkpoint, action, ...deltas] } as unknown as NormalizedTimeline;
    const correlations = createStateActionCorrelations("m", timeline, [action] as unknown as NormalizedTimeline["timeline"], new Map());
    expect(correlations.filter((correlation) => correlation.relation === "present_before_action")).toHaveLength(20);
    expect(correlations.filter((correlation) => correlation.relation === "changed_after_action")).toHaveLength(20);
  });
});
