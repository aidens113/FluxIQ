import { describe, expect, it } from "vitest";
import { FLUXNODE_REPEAT_POLICY_MODES, fluxNodeRepeatPolicyModeSchema } from "../index.ts";

describe("FLUXNODE_REPEAT_POLICY_MODES", () => {
  it("lists the three repeat policy modes in order and freezes the list", () => {
    expect(FLUXNODE_REPEAT_POLICY_MODES).toEqual(["strict", "relaxed", "off"]);
    expect(Object.isFrozen(FLUXNODE_REPEAT_POLICY_MODES)).toBe(true);
  });

  it("accepts only declared repeat policy modes", () => {
    for (const mode of FLUXNODE_REPEAT_POLICY_MODES) {
      expect(fluxNodeRepeatPolicyModeSchema.safeParse(mode).success, mode).toBe(true);
    }
    for (const invalid of ["on", "auto", "loose", "", null, 0, true]) {
      expect(fluxNodeRepeatPolicyModeSchema.safeParse(invalid).success, String(invalid)).toBe(false);
    }
  });
});
