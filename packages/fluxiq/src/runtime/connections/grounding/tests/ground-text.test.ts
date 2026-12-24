import { symbolicObservationSchema } from "@fluxiq/contracts/connections";
import { describe, expect, it } from "vitest";
import { CORE_LEXICON_ENTRIES } from "../../global-model/index.ts";
import { groundAttributeText } from "../index.ts";

describe("grounding/ground-text", () => {
  it("emits strictly valid deterministic observations for all grounded predicates", () => {
    const input = {
      nodeId: "node-42",
      attribute: "label",
      text: "Ceramic Mug $12.50 - 4.5 stars - 25% off - Qty: 2 - 2026-12-23 - In stock - Add to cart",
      lexicon: CORE_LEXICON_ENTRIES,
      stepIndex: 3,
      observedAtMs: 1700000000
    };

    const first = groundAttributeText(input);
    const second = groundAttributeText(input);
    expect(first).toEqual(second);

    for (const observation of first) {
      expect(() => symbolicObservationSchema.parse(observation)).not.toThrow();
    }

    const predicates = new Set(first.map((obs) => obs.predicate));
    expect(predicates).toEqual(
      new Set([
        "text_tokens",
        "parsed_currency",
        "parsed_rating",
        "parsed_percent",
        "parsed_count",
        "parsed_date",
        "phrase_concept"
      ])
    );

    const currencyObs = first.find((obs) => obs.predicate === "parsed_currency");
    expect(currencyObs?.args).toEqual([
      { kind: "nodeId", nodeId: "node-42" },
      { kind: "literal", value: 12.5 },
      { kind: "literal", value: "USD" }
    ]);

    const conceptObservations = first.filter((obs) => obs.predicate === "phrase_concept");
    expect(
      conceptObservations.some(
        (obs) =>
          obs.evidenceGrade === "linguistic_hypothesis" &&
          obs.args[1]?.kind === "literal" &&
          obs.args[1].value === "available" &&
          obs.args[2]?.kind === "literal" &&
          obs.args[2].value === "positive"
      )
    ).toBe(true);
  });

  it("grounds negated availability as negative phrase_concept", () => {
    const observations = groundAttributeText({
      nodeId: "node-99",
      attribute: "status",
      text: "Out of stock",
      lexicon: CORE_LEXICON_ENTRIES
    });

    expect(
      observations.some(
        (obs) =>
          obs.predicate === "phrase_concept" &&
          obs.args[1]?.kind === "literal" &&
          obs.args[1].value === "available" &&
          obs.args[2]?.kind === "literal" &&
          obs.args[2].value === "negative"
      )
    ).toBe(true);
  });

  it("returns empty array for blank text", () => {
    expect(
      groundAttributeText({
        nodeId: "node-empty",
        attribute: "label",
        text: "   ",
        lexicon: CORE_LEXICON_ENTRIES
      })
    ).toEqual([]);
  });
});
