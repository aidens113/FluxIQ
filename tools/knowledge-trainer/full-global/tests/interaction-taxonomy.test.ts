import { describe, expect, it } from "vitest";
import { buildInteractionTaxonomy } from "../interaction-taxonomy.ts";

function hasFact(facts: ReturnType<typeof buildInteractionTaxonomy>["facts"], predicate: string, ...args: (string | boolean)[]): boolean {
  return facts.some((fact) => fact.predicate === predicate && args.every((value, index) => fact.args[index]?.kind === "literal" && fact.args[index].value === value));
}

describe("interaction taxonomy", () => {
  it("covers requested state polarity pairs, neutral control roles, and action risks", () => {
    const result = buildInteractionTaxonomy();
    expect(hasFact(result.facts, "negates", "public", "private")).toBe(true);
    expect(hasFact(result.facts, "supports_state", "checkbox", "checked")).toBe(true);
    expect(hasFact(result.facts, "supports_state", "tab", "selected")).toBe(true);
    expect(hasFact(result.facts, "action_risk", "purchase", "high_stakes", false, true)).toBe(true);
    expect(result.lexicon.some((entry) => entry.concept === "progressbar")).toBe(true);
  });
});
