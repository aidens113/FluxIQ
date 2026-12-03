import { describe, expect, it } from "vitest";
import { automationStudioSiteResetValueReplacements, automationStudioSiteResetValuesOf, automationStudioSiteResetValueWitnessOf } from "../index.ts";

// A read's shown values and an act's replaced values are evidence: however many a page shows or an act replaces, the
// witness keeps them all, where a read past 2,000 values or an act past 256 replacements once had none (t1131).
describe("the value witness of a reset", () => {
  it("takes in a read's shown values however many there are", () => {
    const shown = Object.fromEntries(Array.from({ length: 2_500 }, (_, index) => [`place-${index}`, `value-${index}`]));
    expect(Object.keys(automationStudioSiteResetValuesOf(shown) ?? {})).toHaveLength(2_500);
  });

  it("names every value an act replaced, however many", () => {
    const before = Object.fromEntries(Array.from({ length: 300 }, (_, index) => [`place-${index}`, `old-${index}`]));
    const after = Object.fromEntries(Array.from({ length: 300 }, (_, index) => [`place-${index}`, `new-${index}`]));
    const replaced = automationStudioSiteResetValueReplacements(before, after);
    expect(replaced).toHaveLength(300);
    expect(replaced[299]).toEqual({ place: "place-299", from: "old-299", to: "new-299", newValue: true });
  });

  it("reads a step's diff with every replacement it carries, however many", () => {
    const replaced = Array.from({ length: 300 }, (_, index) => ({ place: `place-${index}`, from: `old-${index}`, to: `new-${index}` }));
    expect(automationStudioSiteResetValueWitnessOf({ page: "page-1", replaced })?.replaced).toHaveLength(300);
  });
});
