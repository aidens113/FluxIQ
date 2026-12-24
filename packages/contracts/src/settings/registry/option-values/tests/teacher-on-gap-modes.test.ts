import { describe, expect, it } from "vitest";
import { FLUXNODE_TEACHER_ON_GAP_MODES, fluxNodeTeacherOnGapModeSchema } from "../index.ts";

describe("FLUXNODE_TEACHER_ON_GAP_MODES", () => {
  it("lists the two teacher-on-gap modes and freezes the list", () => {
    expect(FLUXNODE_TEACHER_ON_GAP_MODES).toEqual(["auto", "off"]);
    expect(Object.isFrozen(FLUXNODE_TEACHER_ON_GAP_MODES)).toBe(true);
  });

  it("accepts only declared teacher-on-gap modes", () => {
    for (const mode of FLUXNODE_TEACHER_ON_GAP_MODES) {
      expect(fluxNodeTeacherOnGapModeSchema.safeParse(mode).success, mode).toBe(true);
    }
    for (const invalid of ["on", "always", "never", "", null, 0, true]) {
      expect(fluxNodeTeacherOnGapModeSchema.safeParse(invalid).success, String(invalid)).toBe(false);
    }
  });
});
