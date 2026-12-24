import {
  computeKnowledgePackDigest,
  knowledgePackSchema
} from "@fluxiq/contracts/connections";
import { describe, expect, it } from "vitest";
import {
  CORE_LEXICON_ENTRIES,
  FLUXIQ_GLOBAL_MODEL_V0,
  GLOBAL_L1_RULES,
  GLOBAL_TAXONOMY_FACTS
} from "../index.ts";

describe("global-model", () => {
  it("validates FLUXIQ_GLOBAL_MODEL_V0 against knowledgePackSchema with matching SHA-256 digest", () => {
    const parsed = knowledgePackSchema.parse(FLUXIQ_GLOBAL_MODEL_V0);
    expect(parsed.layer).toBe("l1_global");
    expect(parsed.license).toBe("Apache-2.0 / CC-BY-4.0 curated");
    expect(parsed.digest).toBe(computeKnowledgePackDigest(FLUXIQ_GLOBAL_MODEL_V0));
  });

  it("has unique IDs across all facts, lexicon entries, and L1 rules", () => {
    const factIds = new Set(GLOBAL_TAXONOMY_FACTS.map((fact) => fact.id));
    expect(factIds.size).toBe(GLOBAL_TAXONOMY_FACTS.length);

    const lexIds = new Set(CORE_LEXICON_ENTRIES.map((entry) => entry.id));
    expect(lexIds.size).toBe(CORE_LEXICON_ENTRIES.length);

    const ruleIds = new Set(GLOBAL_L1_RULES.map((rule) => rule.id));
    expect(ruleIds.size).toBe(GLOBAL_L1_RULES.length);
  });

  it("contains required domain-neutral taxonomy facts and core lexicon concepts", () => {
    const hasFact = (predicate: string, subject: string, object: string): boolean =>
      GLOBAL_TAXONOMY_FACTS.some(
        (fact) =>
          fact.predicate === predicate &&
          fact.args[0]?.kind === "literal" &&
          fact.args[0].value === subject &&
          fact.args[1]?.kind === "literal" &&
          fact.args[1].value === object
      );

    expect(hasFact("is_a", "mug", "drinkware")).toBe(true);
    expect(hasFact("is_a", "drinkware", "product")).toBe(true);
    expect(hasFact("is_a", "beverage_ware", "product")).toBe(true);
    expect(hasFact("negates", "out_of_stock", "available")).toBe(true);
    expect(hasFact("associated_with", "basket", "cart")).toBe(true);
    expect(hasFact("associated_with", "bag", "cart")).toBe(true);

    const concepts = new Set(CORE_LEXICON_ENTRIES.map((entry) => entry.concept));
    const requiredConcepts = [
      "add_to_cart",
      "open_item",
      "submit_form",
      "confirm_order",
      "available",
      "unavailable",
      "auth_gate",
      "next_batch",
      "previous_batch",
      "search",
      "remove_item",
      "validation_error",
      "order_confirmed",
      "triage_flag"
    ];
    for (const concept of requiredConcepts) {
      expect(concepts.has(concept)).toBe(true);
    }
  });

  it("keeps L1 FactRules strictly stratified across strata 0-2 with no cycles", () => {
    const predicateStratum = new Map<string, number>();

    for (const rule of GLOBAL_L1_RULES) {
      expect(rule.kind).toBe("fact");
      expect(rule.layer).toBe("l1_global");
      expect(rule.stratum).toBeGreaterThanOrEqual(0);
      expect(rule.stratum).toBeLessThanOrEqual(2);

      const headPredicate = rule.assert.predicate;
      const existing = predicateStratum.get(headPredicate);
      if (existing !== undefined) {
        expect(existing).toBe(rule.stratum);
      } else {
        predicateStratum.set(headPredicate, rule.stratum);
      }
    }

    for (const rule of GLOBAL_L1_RULES) {
      for (const clause of rule.when) {
        const bodyStratum = predicateStratum.get(clause.atom.predicate);
        if (bodyStratum !== undefined) {
          expect(bodyStratum).toBeLessThan(rule.stratum);
        }
      }
    }
  });
});
