import { describe, expect, it } from "vitest";
import { FLUXNODE_PREDICTION_MODES, fluxNodePredictionModeSchema } from "../index.ts";

describe("FLUXNODE_PREDICTION_MODES", () => {
  it("lists the four prediction modes in rollout order and freezes the list", () => {
    expect(FLUXNODE_PREDICTION_MODES).toEqual(["off", "shadow", "speculate_prep", "speculate_exec"]);
    expect(Object.isFrozen(FLUXNODE_PREDICTION_MODES)).toBe(true);
  });

  it("accepts only declared prediction modes", () => {
    for (const mode of FLUXNODE_PREDICTION_MODES) {
      expect(fluxNodePredictionModeSchema.safeParse(mode).success, mode).toBe(true);
    }
    for (const invalid of ["on", "auto", "speculate", "", null, 0, true]) {
      expect(fluxNodePredictionModeSchema.safeParse(invalid).success, String(invalid)).toBe(false);
    }
  });
});
