// Unit tests for `buildFluxNodePredictionSummary`.

import { fluxNodePredictionSummarySchema, type FluxNodePredictionMode } from "@fluxiq/contracts/fluxnode";
import { describe, expect, it } from "vitest";
import { buildFluxNodePredictionSummary } from "../../../prediction-summary.ts";

describe("buildFluxNodePredictionSummary", () => {
  it("returns undefined when input is absent or when mode is off with zero activity", () => {
    expect(buildFluxNodePredictionSummary(undefined)).toBeUndefined();
    expect(buildFluxNodePredictionSummary({ mode: "off" })).toBeUndefined();
    expect(
      buildFluxNodePredictionSummary({
        mode: "off",
        totalDecisions: 0,
        predicted: 0,
        hits: 0,
        misses: 0,
        overrides: 0,
        editsPromoted: 0,
        speculativeExecuted: 0,
        speculativeSucceeded: 0,
        speculativeFallbacks: 0,
        prepHintsEmitted: 0,
        estimatedLlmCallsSaved: 0,
        estimatedLatencySavedMs: 0,
        estimatedCostSavedUsd: 0
      })
    ).toBeUndefined();
  });

  it("returns a zeroed validated summary when prediction mode is enabled even with zero activity", () => {
    const summary = buildFluxNodePredictionSummary({ mode: "shadow" });
    expect(summary).toEqual({
      mode: "shadow",
      totalDecisions: 0,
      predicted: 0,
      hits: 0,
      misses: 0,
      overrides: 0,
      editsPromoted: 0,
      speculativeExecuted: 0,
      speculativeSucceeded: 0,
      speculativeFallbacks: 0,
      prepHintsEmitted: 0,
      estimatedLlmCallsSaved: 0,
      estimatedLatencySavedMs: 0,
      estimatedCostSavedUsd: 0
    });
    expect(fluxNodePredictionSummarySchema.safeParse(summary).success).toBe(true);
  });

  it("normalizes partial, fractional, negative, and non-finite metrics into a valid summary", () => {
    const summary = buildFluxNodePredictionSummary({
      mode: "speculate_exec",
      totalDecisions: 10.8,
      predicted: 9,
      hits: 7.4,
      misses: -2,
      overrides: Number.NaN,
      editsPromoted: 1,
      speculativeExecuted: 5,
      speculativeSucceeded: 4,
      speculativeFallbacks: 1,
      prepHintsEmitted: 8,
      estimatedLlmCallsSaved: 4,
      estimatedLatencySavedMs: 1234.5,
      estimatedCostSavedUsd: 0.0125
    });
    expect(summary).toEqual({
      mode: "speculate_exec",
      totalDecisions: 10,
      predicted: 9,
      hits: 7,
      misses: 0,
      overrides: 0,
      editsPromoted: 1,
      speculativeExecuted: 5,
      speculativeSucceeded: 4,
      speculativeFallbacks: 1,
      prepHintsEmitted: 8,
      estimatedLlmCallsSaved: 4,
      estimatedLatencySavedMs: 1234.5,
      estimatedCostSavedUsd: 0.0125
    });
    expect(fluxNodePredictionSummarySchema.safeParse(summary).success).toBe(true);
  });

  it("retains summary when mode is off if any activity was recorded", () => {
    const summary = buildFluxNodePredictionSummary({ mode: "off", prepHintsEmitted: 1 });
    expect(summary?.mode).toBe("off");
    expect(summary?.prepHintsEmitted).toBe(1);
  });

  it("rejects an invalid prediction mode via schema validation", () => {
    expect(() =>
      buildFluxNodePredictionSummary({ mode: "invalid" as unknown as FluxNodePredictionMode })
    ).toThrow();
  });
});
