import { describe, expect, it } from "vitest";
import {
  CALIBRATION_METHODS,
  calibrationMethodSchema,
  calibrationStatsSchema
} from "../index.ts";

describe("calibration contracts", () => {
  it("accepts beta_binomial and isotonic calibration records with valid intervals", () => {
    for (const method of CALIBRATION_METHODS) {
      expect(calibrationMethodSchema.parse(method)).toBe(method);
    }

    const betaBinomial = calibrationStatsSchema.parse({
      method: "beta_binomial",
      version: "cal.v1",
      supportCount: 18,
      counterevidenceCount: 2,
      pointEstimate: 0.88,
      lowerBound90: 0.74,
      upperBound90: 0.96,
      heldOutBrierScore: 0.08
    });
    expect(betaBinomial.heldOutBrierScore).toBe(0.08);

    const isotonic = calibrationStatsSchema.parse({
      method: "isotonic",
      version: "cal.v1",
      supportCount: 12,
      counterevidenceCount: 0,
      pointEstimate: 0.95,
      lowerBound90: 0.82,
      upperBound90: 0.99
    });
    expect(isotonic.heldOutBrierScore).toBeUndefined();
  });

  it("rejects zero-sample fabricated probabilities and malformed bounds", () => {
    expect(
      calibrationStatsSchema.safeParse({
        method: "beta_binomial",
        version: "cal.v1",
        supportCount: 0,
        counterevidenceCount: 0,
        pointEstimate: 0.5,
        lowerBound90: 0.1,
        upperBound90: 0.9
      }).success
    ).toBe(false);

    expect(
      calibrationStatsSchema.safeParse({
        method: "beta_binomial",
        version: "cal.v1",
        supportCount: 5,
        counterevidenceCount: 1,
        pointEstimate: 0.95,
        lowerBound90: 0.7,
        upperBound90: 0.9
      }).success
    ).toBe(false);

    expect(
      calibrationStatsSchema.safeParse({
        method: "isotonic",
        version: "cal.v1",
        supportCount: 5,
        counterevidenceCount: 1,
        pointEstimate: 0.8,
        lowerBound90: 0.6,
        upperBound90: 0.9,
        heldOutBrierScore: 1.2
      }).success
    ).toBe(false);
  });
});
