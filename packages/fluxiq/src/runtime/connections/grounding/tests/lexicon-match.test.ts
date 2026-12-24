import { describe, expect, it } from "vitest";
import { CORE_LEXICON_ENTRIES } from "../../global-model/index.ts";
import { matchLexicon } from "../index.ts";

describe("grounding/lexicon-match", () => {
  it("matches exact phrases and synonyms across core concepts", () => {
    const addToBag = matchLexicon("Add to bag", CORE_LEXICON_ENTRIES);
    expect(addToBag[0]).toMatchObject({
      concept: "add_to_cart",
      polarity: "positive",
      strength: 1,
      matchedPhrase: "add to bag",
      entryId: "l1.lex.add_to_cart"
    });

    const addGapped = matchLexicon("Add mug to basket", CORE_LEXICON_ENTRIES);
    expect(addGapped.some((match) => match.concept === "add_to_cart" && match.polarity === "positive")).toBe(true);

    const buyNow = matchLexicon("Order Now", CORE_LEXICON_ENTRIES);
    expect(buyNow[0]?.concept).toBe("add_to_cart");
  });

  it("flips polarity when preceded by negation and applies negatesConcepts", () => {
    const notAvailable = matchLexicon("Not in stock", CORE_LEXICON_ENTRIES);
    expect(notAvailable).toContainEqual(
      expect.objectContaining({
        concept: "available",
        polarity: "negative"
      })
    );

    const soldOut = matchLexicon("Sold out", CORE_LEXICON_ENTRIES);
    expect(soldOut).toContainEqual(
      expect.objectContaining({
        concept: "unavailable",
        polarity: "negative"
      })
    );
    expect(soldOut).toContainEqual(
      expect.objectContaining({
        concept: "available",
        polarity: "negative"
      })
    );

    const cannotSubmit = matchLexicon("Cannot submit", CORE_LEXICON_ENTRIES);
    expect(cannotSubmit).toContainEqual(
      expect.objectContaining({
        concept: "submit_form",
        polarity: "negative"
      })
    );
  });

  it("matches inflected forms via lemmatization", () => {
    const submitting = matchLexicon("Submitting", CORE_LEXICON_ENTRIES);
    expect(submitting[0]).toMatchObject({
      concept: "submit_form",
      polarity: "positive"
    });
    expect(submitting[0]?.strength).toBeGreaterThan(0);
    expect(submitting[0]?.strength).toBeLessThan(1);
  });
});
