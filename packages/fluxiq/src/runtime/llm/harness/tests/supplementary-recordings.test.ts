// The supporting recordings one request shows: whole while they fit the model-view allowance, past it each within its
// share, saying how many steps and methods it left out. The projection itself is never shortened.
import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../core/index.ts";
import { MODEL_VIEW_ALLOWANCE_TOKENS, modelViewTokens } from "../../../model-presentation/index.ts";
import { automationStudioLlmSupplementaryRecordingsShown } from "../supplementary-recordings.ts";

const recording = (id: string, steps: number, label: number): JsonObject => ({
  recordingId: id, description: `Shows ${id}.`, actionCount: steps,
  method: Array.from({ length: steps }, () => "press"),
  steps: Array.from({ length: steps }, (_, index) => ({ kind: "press", label: `${index} ${"x".repeat(label)}` })),
  withheldSteps: 0
});

describe("the supporting recordings a request shows", () => {
  it("are whole while they fit, past the hundred steps and methods they were once cut to", () => {
    const given = [recording("a", 250, 20), recording("b", 150, 20)];
    expect(automationStudioLlmSupplementaryRecordingsShown(given)).toEqual(given);
  });

  it("past the allowance keep every recording and its description, the leading steps that fit, and say what is left out", () => {
    const given = [recording("long", 3_000, 60), recording("short", 5, 10)];
    const before = structuredClone(given);
    const shown = automationStudioLlmSupplementaryRecordingsShown(given);
    expect(given).toEqual(before);
    expect(shown.map((each) => each.description)).toEqual(["Shows long.", "Shows short."]);
    expect(shown[1]).toEqual(given[1]);
    const steps = shown[0]!.steps as JsonObject[];
    expect(steps.length).toBeGreaterThan(50);
    expect(steps).toEqual((given[0]!.steps as JsonObject[]).slice(0, steps.length));
    expect(shown[0]!.stepsLeftOut).toBe(3_000 - steps.length);
    expect(shown[0]!.stepsLeftOutSaid).toContain("steps of this recording");
    expect(modelViewTokens(steps)).toBeLessThanOrEqual(MODEL_VIEW_ALLOWANCE_TOKENS / 2);
  });
});
