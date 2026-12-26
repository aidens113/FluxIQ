import { describe, expect, it } from "vitest";
import type { ConceptLexiconEntry } from "@fluxiq/contracts/connections";
import { CORE_LEXICON_ENTRIES } from "../../global-model/index.ts";
import { analyzeText, groundAttributeText, matchLexicon } from "../index.ts";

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

  it("produces identical deterministic results through the WeakMap inverted index (len > 32)", () => {
    const padding: ConceptLexiconEntry[] = [];
    for (let index = 0; index < 48; index += 1) {
      padding.push({
        id: `l1.pad.${String(index)}`,
        concept: `pad_concept_${String(index)}`,
        surfaceForms: [
          `to the item ${String(index)}`,
          `order padphrase${String(index)}`,
          `in padslot${String(index)}`
        ],
        synonyms: [`add padalias${String(index)}`],
        polarity: "neutral",
        partOfSpeech: "noun",
        layer: "l1_global",
        evidenceGrade: "linguistic_hypothesis",
        matchWeight: 1,
        source: "wordnet-3.1"
      });
    }

    // Small unindexed subset (<= 32 entries) vs full indexed lexicon (> 32 entries).
    const smallSlice = CORE_LEXICON_ENTRIES.slice(0, 20);
    expect(smallSlice.length).toBeLessThanOrEqual(32);
    const largeIndexed: ConceptLexiconEntry[] = [...padding, ...smallSlice];
    expect(largeIndexed.length).toBeGreaterThan(32);

    const probes = [
      "Add to bag",
      "Add add mug to basket",
      "Not in stock",
      "Sold out",
      "Cannot submit",
      "Order Now",
      "Submitting",
      "Item in padslot7"
    ];

    for (const probe of probes.slice(0, 7)) {
      const smallMatches = matchLexicon(probe, smallSlice);
      const indexedFirst = matchLexicon(probe, largeIndexed);
      const indexedWarm = matchLexicon(probe, largeIndexed);
      expect(indexedFirst).toEqual(smallMatches);
      expect(indexedWarm).toEqual(smallMatches);
    }

    expect(matchLexicon("Item in padslot7", largeIndexed)).toContainEqual(
      expect.objectContaining({
        concept: "pad_concept_7",
        entryId: "l1.pad.7",
        matchedPhrase: "in padslot7"
      })
    );

    // Same entry with repeated surface/synonym phrase and context WSD alignment.
    const dupLexicon: ConceptLexiconEntry[] = [
      ...padding,
      {
        id: "l1.lex.dup",
        concept: "save_draft",
        surfaceForms: ["save"],
        synonyms: ["save", "persist draft"],
        polarity: "positive",
        partOfSpeech: "verb",
        layer: "l1_global",
        evidenceGrade: "validated",
        matchWeight: 1,
        source: "oewn-curated"
      }
    ];
    const context = {
      role: "button",
      offeredActions: ["activate"],
      coOccurringConcepts: ["draft", "persist"]
    };
    const coldCtx = matchLexicon("Saving", dupLexicon, context);
    const warmCtx = matchLexicon("Saving", dupLexicon, context);
    expect(coldCtx[0]).toMatchObject({ concept: "save_draft", entryId: "l1.lex.dup" });
    expect(warmCtx).toEqual(coldCtx);
  });

  it("matches identically with precomputed analyzed text and returns [] on fast-path zero-hit strings", () => {
    const smallSlice = CORE_LEXICON_ENTRIES.slice(0, 16);
    const symbolLexicon: readonly ConceptLexiconEntry[] = [
      ...smallSlice,
      {
        id: "l1.lex.symbol-only",
        concept: "USD",
        surfaceForms: ["$"],
        polarity: "neutral",
        partOfSpeech: "symbol",
        layer: "l1_global",
        evidenceGrade: "promoted"
      }
    ];
    const wsdContext = {
      role: "button",
      offeredActions: ["activate"],
      coOccurringConcepts: ["cart", "checkout"]
    };

    const probes = [
      "Add to bag",
      "Add mug to basket",
      "Not in stock",
      "Sold out",
      "Cannot submit",
      "Submitting",
      "Unmatched zzzwidget alpha beta",
      "Not a fictional zzzwidget",
      "$19.99",
      "   "
    ];

    for (const lexicon of [smallSlice, CORE_LEXICON_ENTRIES, symbolLexicon]) {
      for (const probe of probes) {
        const precomputed = analyzeText(probe);
        expect(matchLexicon(probe, lexicon, undefined, precomputed)).toEqual(
          matchLexicon(probe, lexicon)
        );
        expect(matchLexicon(probe, lexicon, wsdContext, precomputed)).toEqual(
          matchLexicon(probe, lexicon, wsdContext)
        );
      }
    }

    // Zero-hit strings short-circuit cleanly to empty matches for both small and large lexicons.
    expect(matchLexicon("Not a fictional zzzwidget", CORE_LEXICON_ENTRIES, wsdContext)).toEqual([]);
    expect(matchLexicon("Not a fictional zzzwidget", smallSlice, wsdContext)).toEqual([]);
    expect(matchLexicon("$", symbolLexicon)).toEqual([]);
    expect(matchLexicon("Add to bag", [])).toEqual([]);

    // groundAttributeText respects maxSemanticChars truncation instead of passing full precomputed analysis.
    const truncatedObs = groundAttributeText({
      nodeId: "n-trunc",
      attribute: "label",
      text: "Plain introductory heading text followed later by Add to cart",
      lexicon: CORE_LEXICON_ENTRIES,
      maxSemanticChars: 24
    });
    expect(truncatedObs.some((obs) => obs.predicate === "phrase_concept")).toBe(false);
    expect(truncatedObs.some((obs) => obs.predicate === "text_tokens")).toBe(true);
  });
});
