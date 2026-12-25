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

  it("splits camelCase, PascalCase, snake_case, and kebab-case while preserving acronyms", () => {
    expect(normalizeText("firstName")).toBe("first name");
    expect(normalizeText("FirstName")).toBe("first name");
    expect(normalizeText("addToCart")).toBe("add to cart");
    expect(normalizeText("userID")).toBe("user id");
    expect(normalizeText("HTTPServer")).toBe("http server");
    expect(normalizeText("XMLHttpRequest")).toBe("xml http request");
    expect(normalizeText("parseHTMLString")).toBe("parse html string");
    expect(normalizeText("in_stock")).toBe("in stock");
    expect(normalizeText("USD API URL")).toBe("usd api url");
    expect(normalizeText("APIs URLs IDs")).toBe("apis urls ids");
    expect(tokenizeText("firstName addToCart userID in_stock out-of-stock")).toEqual([
      "first",
      "name",
      "add",
      "to",
      "cart",
      "user",
      "id",
      "in",
      "stock",
      "out",
      "of",
      "stock"
    ]);
  });

  it("produces deterministic NormalizedText snapshots", () => {
    const first = analyzeText("Purchasing Ceramic Mugs (3 entries submitted)");
    const second = analyzeText("Purchasing Ceramic Mugs (3 entries submitted)");
    expect(first).toEqual(second);
    expect(first.tokens).toEqual(["purchasing", "ceramic", "mugs", "3", "entries", "submitted"]);
    expect(first.lemmas).toEqual(["purchase", "ceramic", "mug", "3", "entry", "submit"]);
  });

  it("handles Object.prototype property names safely without prototype pollution", () => {
    const prototypeNames = [
      "constructor",
      "toString",
      "valueOf",
      "__proto__",
      "hasOwnProperty"
    ] as const;

    for (const token of prototypeNames) {
      const lemma = lemmatizeToken(token);
      expect(typeof lemma).toBe("string");
    }

    expect(lemmatizeToken("constructor")).toBe("constructor");
    expect(lemmatizeToken("toString")).toBe("tostr");
    expect(lemmatizeToken("valueOf")).toBe("valueof");
    expect(lemmatizeToken("__proto__")).toBe("__proto__");
    expect(lemmatizeToken("hasOwnProperty")).toBe("hasownproperty");

    const analyzed = analyzeText("constructor toString valueOf __proto__ hasOwnProperty");
    expect(analyzed.lemmas.every((lemma) => typeof lemma === "string")).toBe(true);
    expect(analyzed.lemmas).toContain("constructor");
    expect(analyzed.lemmas).toContain("string");
    expect(analyzed.lemmas).toContain("value");
    expect(analyzed.lemmas).toContain("proto");
    expect(analyzed.lemmas).toContain("property");
  });
});
