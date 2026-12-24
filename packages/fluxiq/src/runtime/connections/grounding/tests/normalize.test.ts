import { describe, expect, it } from "vitest";
import { analyzeText, lemmatizeToken, normalizeText, tokenizeText } from "../index.ts";

describe("grounding/normalize", () => {
  it("normalizes casing, unicode punctuation, contractions, and whitespace deterministically", () => {
    expect(normalizeText("  Can\u2019t   Add\u2014Item  Now! ")).toBe("cannot add-item now!");
    expect(normalizeText("Don't Submit")).toBe("do not submit");
    expect(normalizeText("Isn't Available")).toBe("is not available");
  });

  it("tokenizes hyphenated, underscored, and punctuated strings cleanly", () => {
    expect(tokenizeText("Out-of-Stock / add_to_cart")).toEqual([
      "out",
      "of",
      "stock",
      "add",
      "to",
      "cart"
    ]);
    expect(tokenizeText("   ")).toEqual([]);
  });

  it("lemmatizes plurals, gerunds, past tense, and irregular forms", () => {
    const expected: readonly (readonly [string, string])[] = [
      ["mugs", "mug"],
      ["purchasing", "purchase"],
      ["submitted", "submit"],
      ["entries", "entry"],
      ["items", "item"],
      ["orders", "order"],
      ["batches", "batch"],
      ["categories", "category"],
      ["removing", "remove"],
      ["cancelled", "cancel"],
      ["verified", "verify"],
      ["bought", "buy"],
      ["status", "status"],
      ["disabled", "disabled"],
      ["glass", "glass"]
    ];

    for (const [input, lemma] of expected) {
      expect(lemmatizeToken(input)).toBe(lemma);
    }
  });

  it("produces deterministic NormalizedText snapshots", () => {
    const first = analyzeText("Purchasing Ceramic Mugs (3 entries submitted)");
    const second = analyzeText("Purchasing Ceramic Mugs (3 entries submitted)");
    expect(first).toEqual(second);
    expect(first.tokens).toEqual(["purchasing", "ceramic", "mugs", "3", "entries", "submitted"]);
    expect(first.lemmas).toEqual(["purchase", "ceramic", "mug", "3", "entry", "submit"]);
  });
});
