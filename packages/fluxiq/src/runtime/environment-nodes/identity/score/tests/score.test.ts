import { describe, expect, it } from "vitest";
import { environmentNodeIdentityRecord } from "../../record/index.ts";
import { KIOSK_RULES, kioskNode } from "../../tests/kiosk-rules.ts";
import { scoreEnvironmentNode } from "../index.ts";

const FULL = { handle: "pay", tags: ["primary"], traits: { kind: "submit" }, count: 3 };

describe("scoreEnvironmentNode", () => {
  const saved = environmentNodeIdentityRecord(KIOSK_RULES, kioskNode("a", "button", "Pay now", 2, { attributes: FULL }));

  it("scores every weighted attribute the saved side has, each by its declared or inferred comparison", () => {
    const score = scoreEnvironmentNode(KIOSK_RULES, saved, kioskNode("b", "button", "Pay now", 2, { attributes: FULL }));
    expect(score).toMatchObject({ normalizedScore: 1, totalScore: 96, possibleScore: 96, contradicted: false });
    expect(score.contributions.map((item) => [item.attribute, item.compare])).toEqual([
      ["handle", "exact"],
      ["role", "loose"],
      ["text", "text"],
      ["path", "path"],
      ["area", "bounds"],
      ["tags", "set"],
      ["traits", "pairs"],
      ["count", "exact"]
    ]);
  });

  it("divides by the weight the saved side has, so a candidate lacking the saved handle but agreeing elsewhere scores below 1", () => {
    const score = scoreEnvironmentNode(KIOSK_RULES, saved, kioskNode("b", "button", "Pay now", 2, { attributes: { tags: ["primary"], traits: { kind: "submit" }, count: 3 } }));
    expect(score.contributions.find((item) => item.attribute === "handle")).toMatchObject({ weight: 26, similarity: null, score: 0 });
    expect(score).toMatchObject({ normalizedScore: 0.729, totalScore: 70, possibleScore: 96 });
  });

  it("gives a candidate sharing only one low-weight attribute that one attribute's share of the saved weight", () => {
    const score = scoreEnvironmentNode(KIOSK_RULES, saved, { attributes: { role: "button" } });
    expect(score).toMatchObject({ normalizedScore: 0.104, totalScore: 10, possibleScore: 96 });
  });

  it("adds nothing for an attribute only the candidate has", () => {
    const bare = environmentNodeIdentityRecord(KIOSK_RULES, kioskNode("a", "button", "Pay now", 2));
    const score = scoreEnvironmentNode(KIOSK_RULES, bare, kioskNode("b", "button", "Pay now", 2, { attributes: { ...FULL, value: "ready" } }));
    expect(score).toMatchObject({ normalizedScore: 1, totalScore: 55, possibleScore: 55 });
    expect(score.contributions.map((item) => item.attribute)).toEqual(["role", "text", "path", "area"]);
  });

  it("scores 0 over the saved weight when the two sides share no weighted attribute", () => {
    expect(scoreEnvironmentNode(KIOSK_RULES, saved, { attributes: { note: "x", other: "y" } })).toMatchObject({ normalizedScore: 0, totalScore: 0, possibleScore: 96 });
  });

  it("scores 0 over nothing when the saved side has no weighted attribute", () => {
    expect(scoreEnvironmentNode(KIOSK_RULES, { attributes: { note: "x" } }, kioskNode("b", "button", "Pay now", 2))).toMatchObject({ normalizedScore: 0, totalScore: 0, possibleScore: 0 });
  });

  it("marks a different exact identifier as contradicted and charges it", () => {
    const score = scoreEnvironmentNode(KIOSK_RULES, saved, kioskNode("b", "button", "Pay now", 2, { attributes: { ...FULL, handle: "refund" } }));
    expect(score.contradicted).toBe(true);
    expect(score.contributions.find((item) => item.attribute === "handle")).toMatchObject({ similarity: -0.8, score: -20.8 });
    expect(score).toMatchObject({ totalScore: 49.2, possibleScore: 96, normalizedScore: 0.513 });
  });

  it("treats a value whose inferred comparison differs as missing: similarity 0, its weight still counted", () => {
    const score = scoreEnvironmentNode(KIOSK_RULES, saved, kioskNode("b", "button", "Pay now", 2, { attributes: { ...FULL, count: "3" } }));
    expect(score.contributions.find((item) => item.attribute === "count")).toMatchObject({ compare: "exact", similarity: null, score: 0 });
    expect(score).toMatchObject({ normalizedScore: 0.958, totalScore: 92, possibleScore: 96 });
  });

  it("never scores an undeclared attribute or one with no weight", () => {
    const withExtras = environmentNodeIdentityRecord(KIOSK_RULES, kioskNode("a", "button", "Pay now", 2, { attributes: { ...FULL, note: "one", hint: "two", extra: "three" } }));
    const against = kioskNode("b", "button", "Pay now", 2, { attributes: { ...FULL, note: "other", hint: "other", extra: "other" } });
    const score = scoreEnvironmentNode(KIOSK_RULES, withExtras, against);
    expect(score).toMatchObject({ normalizedScore: 1, totalScore: 96, possibleScore: 96 });
    expect(score.contributions.some((item) => ["note", "hint", "extra"].includes(item.attribute))).toBe(false);
  });

  it("never reads a secret attribute on either side", () => {
    const field = environmentNodeIdentityRecord(KIOSK_RULES, kioskNode("f", "field", "Code", 1, { attributes: { value: "1234" }, secret: ["value"] }));
    const score = scoreEnvironmentNode(KIOSK_RULES, field, kioskNode("g", "field", "Code", 1, { attributes: { value: "1234" }, secret: ["value"] }));
    expect(score.contributions.map((item) => item.attribute)).toEqual(["role", "text", "path", "area"]);
    const plain = environmentNodeIdentityRecord(KIOSK_RULES, kioskNode("f", "field", "Code", 1, { attributes: { value: "1234" } }));
    const againstSecret = scoreEnvironmentNode(KIOSK_RULES, plain, kioskNode("g", "field", "Code", 1, { attributes: { value: "1234" }, secret: ["value"] }));
    expect(againstSecret.contributions.find((item) => item.attribute === "value")).toMatchObject({ similarity: null, score: 0 });
    expect(againstSecret).toMatchObject({ totalScore: 55, possibleScore: 61, normalizedScore: 0.902 });
  });
});
