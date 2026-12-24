import { describe, expect, it } from "vitest";
import { POLARITIES, conceptLexiconEntrySchema, polaritySchema } from "../index.ts";

describe("lexicon contracts", () => {
  it("validates polarities and concept lexicon entries", () => {
    for (const polarity of POLARITIES) {
      expect(polaritySchema.parse(polarity)).toBe(polarity);
    }

    const entry = conceptLexiconEntrySchema.parse({
      id: "lex.availability.out_of_stock",
      concept: "out_of_stock",
      surfaceForms: ["out of stock", "sold out", "unavailable"],
      polarity: "negative",
      partOfSpeech: "phrase",
      layer: "l1_global",
      evidenceGrade: "linguistic_hypothesis",
      matchWeight: 0.9,
      negatesConcepts: ["available"],
      source: "oewn",
      license: "CC-BY-4.0"
    });
    expect(entry.negatesConcepts).toEqual(["available"]);

    expect(
      conceptLexiconEntrySchema.safeParse({
        ...entry,
        surfaceForms: []
      }).success
    ).toBe(false);
    expect(
      conceptLexiconEntrySchema.safeParse({
        ...entry,
        matchWeight: -0.1
      }).success
    ).toBe(false);
  });
});
