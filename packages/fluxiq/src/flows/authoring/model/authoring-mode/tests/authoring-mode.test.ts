import { describe, expect, it } from "vitest";
import { AUTOMATION_STUDIO_AUTHORING_MODE_DEFAULT, AUTOMATION_STUDIO_AUTHORING_MODE_ENV, AUTOMATION_STUDIO_AUTHORING_MODES, isAutomationStudioAuthoringMode, resolveAutomationStudioAuthoringMode } from "../index.ts";

describe("authoring mode", () => {
  it("is answer-first, the only mode (t1114), when unset, blank or named", () => {
    expect(AUTOMATION_STUDIO_AUTHORING_MODES).toEqual(["answer-first"]);
    expect(AUTOMATION_STUDIO_AUTHORING_MODE_DEFAULT).toBe("answer-first");
    expect(resolveAutomationStudioAuthoringMode({})).toBe("answer-first");
    expect(resolveAutomationStudioAuthoringMode({ [AUTOMATION_STUDIO_AUTHORING_MODE_ENV]: "" })).toBe("answer-first");
    expect(resolveAutomationStudioAuthoringMode({ [AUTOMATION_STUDIO_AUTHORING_MODE_ENV]: "  " })).toBe("answer-first");
    expect(resolveAutomationStudioAuthoringMode({ [AUTOMATION_STUDIO_AUTHORING_MODE_ENV]: " answer-first " })).toBe("answer-first");
  });

  it.each(["legacy", "candidate", "project", "configured", "1"])("refuses %s rather than building another way", (value) => {
    expect(() => resolveAutomationStudioAuthoringMode({ [AUTOMATION_STUDIO_AUTHORING_MODE_ENV]: value })).toThrow(/FLUXIQ_AUTHORING_MODE must be one of answer-first/u);
  });

  it("recognizes only answer-first", () => {
    expect(isAutomationStudioAuthoringMode("answer-first")).toBe(true);
    for (const value of ["legacy", "candidate", "project", "ANSWER-FIRST", "", null, undefined, 1]) expect(isAutomationStudioAuthoringMode(value)).toBe(false);
  });
});
