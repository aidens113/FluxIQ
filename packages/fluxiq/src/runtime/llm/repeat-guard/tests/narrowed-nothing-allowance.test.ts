// A condition that narrowed nothing quotes every value it read while they fit its share of the
// model-view allowance (it once quoted three), and says how many it left out past it.
import { describe, expect, it } from "vitest";
import { automationStudioLlmEvidenceNarrowedNothing } from "../narrowed-nothing.ts";

describe("the narrowed-nothing note and the allowance", () => {
  it("quotes every value read, past the old three", () => {
    const keptValues = Array.from({ length: 12 }, (_, index) => `value ${index}`);
    const said = automationStudioLlmEvidenceNarrowedNothing({ position: 2, conditions: [{ kept: 12, rejected: 0, keptValues }] })!;
    for (const value of keptValues) expect(said).toContain(JSON.stringify(value));
    expect(said).not.toContain("not listed here");
  });

  it("past the condition's share says how many values it did not list", () => {
    const keptValues = Array.from({ length: 400 }, (_, index) => `${index} ${"w".repeat(600)}`);
    const said = automationStudioLlmEvidenceNarrowedNothing({ position: 2, conditions: [{ kept: 400, rejected: 0, keptValues }] })!;
    expect(said).toMatch(/and \d+ more values not listed here/u);
  });
});
