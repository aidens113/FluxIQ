import { describe, expect, it } from "vitest";
import { AUTOMATION_STUDIO_AUTHORING_MODE_DEFAULT, AUTOMATION_STUDIO_AUTHORING_MODES, isAutomationStudioAuthoringMode, resolveAutomationStudioAuthoringMode } from "../index.ts";

describe("authoring mode", () => {
  it("is always answer-first, the only mode (t1114)", () => {
    expect(AUTOMATION_STUDIO_AUTHORING_MODES).toEqual(["answer-first"]);
    expect(AUTOMATION_STUDIO_AUTHORING_MODE_DEFAULT).toBe("answer-first");
    expect(resolveAutomationStudioAuthoringMode()).toBe("answer-first");
  });

  it("recognizes only answer-first", () => {
    expect(isAutomationStudioAuthoringMode("answer-first")).toBe(true);
    for (const value of ["legacy", "candidate", "project", "ANSWER-FIRST", "", null, undefined, 1]) expect(isAutomationStudioAuthoringMode(value)).toBe(false);
  });
});
