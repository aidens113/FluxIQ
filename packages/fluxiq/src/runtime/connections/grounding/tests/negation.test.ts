import { describe, expect, it } from "vitest";
import {
  analyzeNegation,
  detectPolarity,
  findNegatedTokenIndices,
  flipPolarity
} from "../index.ts";

describe("grounding/negation", () => {
  it("detects negative polarity across phrases, negation triggers, and un- prefixes", () => {
    const negativeSamples = [
      "not available",
      "Out of stock",
      "SOLD OUT",
      "Unavailable",
      "Disabled",
      "Cannot submit",
      "Can't add to cart",
      "No items",
      "Unverified account",
      "Unassigned record",
      "Access denied"
    ];

    for (const sample of negativeSamples) {
      expect(detectPolarity(sample)).toBe("negative");
      expect(analyzeNegation(sample).negated).toBe(true);
    }
  });

  it("detects positive polarity for affirmative phrases without false un- triggers", () => {
    expect(detectPolarity("In stock")).toBe("positive");
    expect(detectPolarity("Available now")).toBe("positive");
    expect(detectPolarity("Order confirmed")).toBe("positive");
    expect(detectPolarity("Unique ceramic mug")).toBe("neutral");
    expect(detectPolarity("Unit 4")).toBe("neutral");
  });

  it("scopes negation indices within clauses and resets after clause boundaries", () => {
    const indices = findNegatedTokenIndices("Not available, in stock soon");
    expect([...indices]).toEqual([1]);

    const contrastive = findNegatedTokenIndices("No items left but available later");
    expect([...contrastive]).toEqual([1, 2]);

    const coordinated = findNegatedTokenIndices("not in stock and blue");
    expect([...coordinated]).toEqual([1, 2]);

    expect([...findNegatedTokenIndices("not expensive and in stock")]).toEqual([1]);
    expect([...findNegatedTokenIndices("not available; in stock")]).toEqual([1]);
    expect([...findNegatedTokenIndices("not available. in stock")]).toEqual([1]);
    expect([...findNegatedTokenIndices("not available yet available")]).toEqual([1]);
    expect([...findNegatedTokenIndices("not available however available")]).toEqual([1]);

    expect([...findNegatedTokenIndices("neither red nor blue")]).toEqual([1, 3]);
    expect([...findNegatedTokenIndices("neither available nor in stock")]).toEqual([1, 3, 4]);
  });

  it("flips polarity deterministically", () => {
    expect(flipPolarity("positive")).toBe("negative");
    expect(flipPolarity("negative")).toBe("positive");
    expect(flipPolarity("neutral")).toBe("negative");
  });
});
