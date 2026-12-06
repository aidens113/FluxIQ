import { describe, expect, it } from "vitest";
import { refuseLegacyAuthoringModeEnv } from "../index.ts";

describe("refuseLegacyAuthoringModeEnv", () => {
  it("accepts unset, blank or answer-first", () => {
    expect(() => refuseLegacyAuthoringModeEnv({})).not.toThrow();
    expect(() => refuseLegacyAuthoringModeEnv({ FLUXIQ_AUTHORING_MODE: "" })).not.toThrow();
    expect(() => refuseLegacyAuthoringModeEnv({ FLUXIQ_AUTHORING_MODE: "  " })).not.toThrow();
    expect(() => refuseLegacyAuthoringModeEnv({ FLUXIQ_AUTHORING_MODE: " answer-first " })).not.toThrow();
  });

  it.each(["legacy", "candidate", "project", "configured", "1"])("refuses retired value %s", (value) => {
    expect(() => refuseLegacyAuthoringModeEnv({ FLUXIQ_AUTHORING_MODE: value })).toThrow(/FLUXIQ_AUTHORING_MODE must be one of answer-first/u);
  });
});
