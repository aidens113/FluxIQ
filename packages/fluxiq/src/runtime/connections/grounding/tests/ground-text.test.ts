import { symbolicObservationSchema } from "@fluxiq/contracts/connections";
import type { ConceptLexiconEntry } from "@fluxiq/contracts/connections";
import { describe, expect, it } from "vitest";
import { CORE_LEXICON_ENTRIES } from "../../global-model/index.ts";
import { extractCurrencyCodes, groundAttributeText } from "../index.ts";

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
        "parsed_metric",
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

  it("grounds typed date-times, file formats, model currencies, and countries", () => {
    const observations = groundAttributeText({
      nodeId: "node-typed",
      attribute: "summary",
      text: "United States; California; BGN 12.50; report.pdf; updated 2026-12-24T09:30:15Z",
      lexicon: [
        { id: "country-us", concept: "country_us", surfaceForms: ["United States", "US", "USA"], polarity: "neutral", layer: "l1_global", evidenceGrade: "promoted" },
        { id: "currency-bgn", concept: "BGN", surfaceForms: ["BGN", "Bulgarian lev"], polarity: "neutral", partOfSpeech: "symbol", layer: "l1_global", evidenceGrade: "promoted" },
        { id: "region-ca", concept: "region_ca", surfaceForms: ["California", "US-CA"], polarity: "neutral", layer: "l1_global", evidenceGrade: "promoted" }
      ]
    });
    expect(observations.some((entry) => entry.predicate === "parsed_country" && entry.args[1]?.kind === "literal" && entry.args[1].value === "country_us")).toBe(true);
    expect(observations.some((entry) => entry.predicate === "parsed_currency" && entry.args[2]?.kind === "literal" && entry.args[2].value === "BGN")).toBe(true);
    expect(observations.some((entry) => entry.predicate === "parsed_region" && entry.args[1]?.kind === "literal" && entry.args[1].value === "region_ca")).toBe(true);
    expect(observations.some((entry) => entry.predicate === "parsed_file_extension" && entry.args[1]?.kind === "literal" && entry.args[1].value === "pdf")).toBe(true);
    expect(observations.some((entry) => entry.predicate === "parsed_datetime" && entry.args[1]?.kind === "literal" && entry.args[1].value === "2026-12-24T09:30:15Z")).toBe(true);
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

  it("caches extracted currency codes per lexicon reference without cross-lexicon bleed", () => {
    let elementReadCount = 0;
    const rawLexiconA: ConceptLexiconEntry[] = [
      {
        id: "currency-bgn",
        concept: "BGN",
        surfaceForms: ["BGN"],
        polarity: "neutral",
        partOfSpeech: "symbol",
        layer: "l1_global",
        evidenceGrade: "promoted"
      },
      {
        id: "non-symbol",
        concept: "USD",
        surfaceForms: ["USD"],
        polarity: "neutral",
        partOfSpeech: "noun",
        layer: "l1_global",
        evidenceGrade: "promoted"
      },
      {
        id: "invalid-len-symbol",
        concept: "EURO",
        surfaceForms: ["EURO"],
        polarity: "neutral",
        partOfSpeech: "symbol",
        layer: "l1_global",
        evidenceGrade: "promoted"
      }
    ];
    const trackedLexiconA = new Proxy(rawLexiconA, {
      get(target, prop, receiver) {
        if (prop === "0" || prop === "1" || prop === "2") {
          elementReadCount += 1;
        }
        return Reflect.get(target, prop, receiver);
      }
    });

    const lexiconB: readonly ConceptLexiconEntry[] = [
      {
        id: "currency-czk",
        concept: "CZK",
        surfaceForms: ["CZK"],
        polarity: "neutral",
        partOfSpeech: "symbol",
        layer: "l1_global",
        evidenceGrade: "promoted"
      },
      {
        id: "currency-pln",
        concept: "PLN",
        surfaceForms: ["PLN"],
        polarity: "neutral",
        partOfSpeech: "symbol",
        layer: "l1_global",
        evidenceGrade: "promoted"
      }
    ];

    const firstCodesA = extractCurrencyCodes(trackedLexiconA);
    const readsAfterFirst = elementReadCount;
    const secondCodesA = extractCurrencyCodes(trackedLexiconA);
    expect(firstCodesA).toEqual(["BGN"]);
    expect(secondCodesA).toBe(firstCodesA);
    expect(elementReadCount).toBe(readsAfterFirst);

    const codesB = extractCurrencyCodes(lexiconB);
    expect(codesB).toEqual(["CZK", "PLN"]);
    expect(extractCurrencyCodes(lexiconB)).toBe(codesB);
    expect(codesB).not.toBe(firstCodesA);

    const groundedA1 = groundAttributeText({
      nodeId: "node-a1",
      attribute: "label",
      text: "BGN 19.50",
      lexicon: trackedLexiconA
    });
    const groundedA2 = groundAttributeText({
      nodeId: "node-a2",
      attribute: "label",
      text: "BGN 42.00",
      lexicon: trackedLexiconA
    });
    const groundedB = groundAttributeText({
      nodeId: "node-b1",
      attribute: "label",
      text: "CZK 250.00",
      lexicon: lexiconB
    });

    expect(
      groundedA1.some(
        (obs) =>
          obs.predicate === "parsed_currency" &&
          obs.args[1]?.kind === "literal" &&
          obs.args[1].value === 19.5 &&
          obs.args[2]?.kind === "literal" &&
          obs.args[2].value === "BGN"
      )
    ).toBe(true);
    expect(
      groundedA2.some(
        (obs) =>
          obs.predicate === "parsed_currency" &&
          obs.args[1]?.kind === "literal" &&
          obs.args[1].value === 42 &&
          obs.args[2]?.kind === "literal" &&
          obs.args[2].value === "BGN"
      )
    ).toBe(true);
      expect(
        groundedB.some(
          (obs) =>
            obs.predicate === "parsed_currency" &&
            obs.args[1]?.kind === "literal" &&
            obs.args[1].value === 250 &&
            obs.args[2]?.kind === "literal" &&
            obs.args[2].value === "CZK"
        )
      ).toBe(true);
    });

  it("emits parsed_metric, parsed_abbreviated_number, parsed_duration, and parsed_relative_time observations", () => {
    const observations = groundAttributeText({
      nodeId: "node-metrics",
      attribute: "meta",
      text: "12.4k | 1,234 stars | 234 comments | lvl 75 | 3d 4h 22m | 3 hours ago",
      lexicon: CORE_LEXICON_ENTRIES
    });

    for (const observation of observations) {
      expect(() => symbolicObservationSchema.parse(observation)).not.toThrow();
    }

    expect(observations).toContainEqual(
      expect.objectContaining({
        predicate: "parsed_abbreviated_number",
        args: [
          { kind: "nodeId", nodeId: "node-metrics" },
          { kind: "literal", value: 12400 },
          { kind: "literal", value: "k" }
        ]
      })
    );
    expect(observations).toContainEqual(
      expect.objectContaining({
        predicate: "parsed_metric",
        args: [
          { kind: "nodeId", nodeId: "node-metrics" },
          { kind: "literal", value: 1234 },
          { kind: "literal", value: "star" }
        ]
      })
    );
    expect(observations).toContainEqual(
      expect.objectContaining({
        predicate: "parsed_metric",
        args: [
          { kind: "nodeId", nodeId: "node-metrics" },
          { kind: "literal", value: 234 },
          { kind: "literal", value: "comment" }
        ]
      })
    );
    expect(observations).toContainEqual(
      expect.objectContaining({
        predicate: "parsed_metric",
        args: [
          { kind: "nodeId", nodeId: "node-metrics" },
          { kind: "literal", value: 75 },
          { kind: "literal", value: "lvl" }
        ]
      })
    );
    expect(observations).toContainEqual(
      expect.objectContaining({
        predicate: "parsed_duration",
        args: [
          { kind: "nodeId", nodeId: "node-metrics" },
          { kind: "literal", value: 274920 }
        ]
      })
    );
    expect(observations).toContainEqual(
      expect.objectContaining({
        predicate: "parsed_relative_time",
        args: [
          { kind: "nodeId", nodeId: "node-metrics" },
          { kind: "literal", value: -10800 }
        ]
      })
    );
  });

  it("supports unified optional wsdContext disambiguation directly in groundAttributeText", () => {
    const lexicon: readonly ConceptLexiconEntry[] = [
      {
        id: "lex.place_order",
        concept: "place_order",
        surfaceForms: ["order"],
        synonyms: ["purchase", "checkout"],
        polarity: "positive",
        partOfSpeech: "verb",
        layer: "l1_global",
        evidenceGrade: "linguistic_hypothesis",
        source: "oewn-curated"
      },
      {
        id: "lex.sort_order",
        concept: "sort_order",
        surfaceForms: ["order"],
        synonyms: ["ascending", "descending", "rank"],
        polarity: "positive",
        partOfSpeech: "noun",
        layer: "l1_global",
        evidenceGrade: "linguistic_hypothesis",
        source: "oewn-curated"
      }
    ];

    const buttonObs = groundAttributeText({
      nodeId: "node-btn",
      attribute: "label",
      text: "Order",
      lexicon,
      wsdContext: {
        role: "button",
        offeredActions: ["activate", "commit_order"],
        coOccurringConcepts: ["cart", "checkout"],
        maxSensesPerSpan: 1
      }
    });
    const labelObs = groundAttributeText({
      nodeId: "node-lbl",
      attribute: "label",
      text: "Order",
      lexicon,
      wsdContext: {
        role: "label",
        coOccurringConcepts: ["ascending", "rank"],
        maxSensesPerSpan: 1
      }
    });

    expect(buttonObs.filter((o) => o.predicate === "phrase_concept").map((o) => o.args[1])).toEqual([
      { kind: "literal", value: "place_order" }
    ]);
    expect(labelObs.filter((o) => o.predicate === "phrase_concept").map((o) => o.args[1])).toEqual([
      { kind: "literal", value: "sort_order" }
    ]);
  });
});
