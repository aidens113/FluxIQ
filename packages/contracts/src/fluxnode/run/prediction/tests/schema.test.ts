import { describe, expect, it } from "vitest";
import { fluxNodePredictionSummarySchema } from "../index.ts";

const VALID_SUMMARY = {
  mode: "speculate_exec",
  totalDecisions: 12,
  predicted: 10,
  hits: 8,
  misses: 1,
  overrides: 1,
  editsPromoted: 1,
  speculativeExecuted: 5,
  speculativeSucceeded: 4,
  speculativeFallbacks: 1,
  prepHintsEmitted: 7,
  estimatedLlmCallsSaved: 4,
  estimatedLatencySavedMs: 1234.5,
  estimatedCostSavedUsd: 0.042
};

describe("fluxNodePredictionSummarySchema", () => {
  it("accepts a valid prediction summary", () => {
    expect(fluxNodePredictionSummarySchema.safeParse(VALID_SUMMARY).success).toBe(true);
  });

  it("rejects unknown keys, invalid mode, negative counts, fractional counts, and non-finite metrics", () => {
    expect(fluxNodePredictionSummarySchema.safeParse({ ...VALID_SUMMARY, extra: 1 }).success).toBe(false);
    expect(fluxNodePredictionSummarySchema.safeParse({ ...VALID_SUMMARY, mode: "always" }).success).toBe(false);
    expect(fluxNodePredictionSummarySchema.safeParse({ ...VALID_SUMMARY, hits: -1 }).success).toBe(false);
    expect(fluxNodePredictionSummarySchema.safeParse({ ...VALID_SUMMARY, hits: 1.5 }).success).toBe(false);
    expect(fluxNodePredictionSummarySchema.safeParse({ ...VALID_SUMMARY, estimatedLatencySavedMs: -0.1 }).success).toBe(false);
    expect(fluxNodePredictionSummarySchema.safeParse({ ...VALID_SUMMARY, estimatedLatencySavedMs: Number.POSITIVE_INFINITY }).success).toBe(false);
    expect(fluxNodePredictionSummarySchema.safeParse({ ...VALID_SUMMARY, estimatedCostSavedUsd: Number.NaN }).success).toBe(false);
  });
});
