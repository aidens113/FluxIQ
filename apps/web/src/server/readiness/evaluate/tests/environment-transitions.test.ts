import { describe, expect, it } from "vitest";
import { evaluateEnvironmentTransitions } from "../../index";

const base = { nowMs: 10_000_000, thresholdMs: 600_000 };

describe("evaluateEnvironmentTransitions", () => {
  it("is not configured without a source", () => expect(evaluateEnvironmentTransitions({ ...base, facts: null })).toEqual({ state: "not-configured" }));
  it("raises for a transition older than the threshold, counting it, and clears when it settles", () => {
    const stuck = { desired: "running", observed: "stopped", updatedAtMs: 1_000_000 };
    expect(evaluateEnvironmentTransitions({ ...base, facts: [stuck, { desired: "running", observed: "running", updatedAtMs: 1 }] })).toEqual({
      state: "alerts",
      alerts: [{ kind: "environment_transition_stuck", severity: "critical", since: new Date(1_000_000).toISOString(), code: "state_differs_too_long", count: 1 }]
    });
    expect(evaluateEnvironmentTransitions({ ...base, facts: [{ ...stuck, observed: "running" }] })).toEqual({ state: "ok" });
  });
  it("does not raise for a recent transition", () => expect(evaluateEnvironmentTransitions({ ...base, facts: [{ desired: "stopped", observed: "running", updatedAtMs: 9_900_000 }] })).toEqual({ state: "ok" }));
});
