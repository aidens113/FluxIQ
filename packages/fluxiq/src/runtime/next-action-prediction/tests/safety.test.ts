import { describe, expect, it } from "vitest";
import {
  evaluateSpeculativeExecutionSafety,
  isSpeculativeExecutionAllowed,
  type PredictionSafetyInput
} from "../index.ts";

function baseInput(overrides: Partial<PredictionSafetyInput> = {}): PredictionSafetyInput {
  return {
    action: { returns: "data", speculative: false },
    mutates: false,
    declaredConsequences: [],
    hasSecretParamOrAttr: false,
    stats: { ewmaConfidence: 0.9, hits: 6 },
    policy: { minConfidence: 0.85, minObservations: 5 },
    inCooldown: false,
    ...overrides
  };
}

describe("next-action prediction fail-closed safety gate", () => {
  it("allows non-mutating data reads and explicitly speculative non-lasting actions", () => {
    expect(evaluateSpeculativeExecutionSafety(baseInput())).toEqual({ allowed: true });
    expect(isSpeculativeExecutionAllowed(baseInput())).toBe(true);

    const optIn = baseInput({
      action: { returns: "view", speculative: true },
      mutates: true
    });
    expect(evaluateSpeculativeExecutionSafety(optIn)).toEqual({ allowed: true });
  });

  it("denies every fail-closed condition", () => {
    expect(evaluateSpeculativeExecutionSafety(baseInput({ inCooldown: true }))).toEqual({
      allowed: false,
      reason: "cooldown"
    });
    expect(
      evaluateSpeculativeExecutionSafety(baseInput({ action: { returns: "data", lasting: "delete", speculative: true } }))
    ).toEqual({ allowed: false, reason: "lasting_action" });
    expect(
      evaluateSpeculativeExecutionSafety(baseInput({ action: { returns: "data", consequences: "declared", speculative: true } }))
    ).toEqual({ allowed: false, reason: "declared_consequences" });
    expect(
      evaluateSpeculativeExecutionSafety(
        baseInput({ action: { returns: "data", consequences: { declaredWhen: "commit" }, speculative: true } })
      )
    ).toEqual({ allowed: false, reason: "declared_consequences" });
    expect(
      evaluateSpeculativeExecutionSafety(baseInput({ declaredConsequences: ["external_write"] }))
    ).toEqual({ allowed: false, reason: "declared_consequences" });
    expect(
      evaluateSpeculativeExecutionSafety(baseInput({ hasSecretParamOrAttr: true }))
    ).toEqual({ allowed: false, reason: "secret_bound" });
    expect(
      evaluateSpeculativeExecutionSafety(baseInput({ action: { returns: "view" }, mutates: false }))
    ).toEqual({ allowed: false, reason: "not_speculative" });
    expect(
      evaluateSpeculativeExecutionSafety(baseInput({ action: { returns: "data" }, mutates: true }))
    ).toEqual({ allowed: false, reason: "not_speculative" });
    expect(
      evaluateSpeculativeExecutionSafety(baseInput({ action: { returns: "data" }, mutates: undefined }))
    ).toEqual({ allowed: false, reason: "not_speculative" });
    expect(
      evaluateSpeculativeExecutionSafety(baseInput({ stats: { ewmaConfidence: 0.9, hits: 4 } }))
    ).toEqual({ allowed: false, reason: "insufficient_observations" });
    expect(
      evaluateSpeculativeExecutionSafety(baseInput({ stats: { ewmaConfidence: 0.84, hits: 5 } }))
    ).toEqual({ allowed: false, reason: "low_confidence" });
    expect(
      evaluateSpeculativeExecutionSafety(baseInput({ stats: { ewmaConfidence: Number.NaN, hits: 10 } }))
    ).toEqual({ allowed: false, reason: "low_confidence" });
  });
});
