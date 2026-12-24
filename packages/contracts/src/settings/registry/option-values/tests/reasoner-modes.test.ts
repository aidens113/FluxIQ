import { describe, expect, it } from "vitest";
import { FLUXNODE_REASONER_MODES, fluxNodeReasonerModeSchema } from "../index.ts";

describe("FLUXNODE_REASONER_MODES", () => {
  it("lists the two reasoner modes and freezes the list", () => {
    expect(FLUXNODE_REASONER_MODES).toEqual(["llm", "symbolic"]);
    expect(Object.isFrozen(FLUXNODE_REASONER_MODES)).toBe(true);
  });

  it("accepts only declared reasoner modes", () => {
    for (const mode of FLUXNODE_REASONER_MODES) {
      expect(fluxNodeReasonerModeSchema.safeParse(mode).success, mode).toBe(true);
    }
    for (const invalid of ["auto", "hybrid", "neural", "", null, 0, true]) {
      expect(fluxNodeReasonerModeSchema.safeParse(invalid).success, String(invalid)).toBe(false);
    }
  });
});
