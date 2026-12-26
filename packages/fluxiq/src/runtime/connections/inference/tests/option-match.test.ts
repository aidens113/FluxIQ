import { describe, expect, it } from "vitest";
import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
import type { FactAtom, FactTerm, KnowledgeFact, KnowledgePack } from "@fluxiq/contracts/connections";
import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { SHARED_BENCHMARK_ENVIRONMENT } from "../../benchmarks/index.ts";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { analyzeText, groundAttributeText } from "../../grounding/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";
import { buildUnificationContext, runStratifiedInference, unifyAtom } from "../index.ts";
import { extractDirectedOptionQuery, inferSortDirection } from "../option-match.ts";

function lit(value: string): FactTerm {
  return { kind: "literal", value };
}

function v(name: string, valueType?: string): FactTerm {
  return valueType !== undefined ? { kind: "variable", name, valueType } : { kind: "variable", name };
}

function atom(predicate: string, ...args: FactTerm[]): FactAtom {
  return { predicate, args };
}

function makeFactPack(id: string, facts: readonly KnowledgeFact[]): KnowledgePack {
  const base = {
    schemaVersion: "1.0.0" as const,
    id,
    name: id,
    version: "1.0.0",
    layer: "l2_environment" as const,
    environmentId: SHARED_BENCHMARK_ENVIRONMENT.id,
    facts: [...facts],
    lexicon: [],
    rules: []
  };
  return { ...base, digest: computeKnowledgePackDigest(base) };
}

function createHarness(nodes: readonly EnvironmentNode[], extraFacts: readonly KnowledgeFact[] = []) {
  const packs = extraFacts.length > 0 ? [FLUXIQ_GLOBAL_MODEL_V0, makeFactPack("test.option_match", extraFacts)] : [FLUXIQ_GLOBAL_MODEL_V0];
  const kb = compileKnowledgeBase(packs, SHARED_BENCHMARK_ENVIRONMENT);
  const view: EnvironmentView = {
    settled: true,
    context: { location: "app://catalog/sort" },
    nodes: [...nodes]
  };
  const workingMemory = ingestEnvironmentView({
    environment: SHARED_BENCHMARK_ENVIRONMENT,
    view,
    lexicon: kb.lexicon,
    groundText: (input) =>
      groundAttributeText({
        nodeId: input.nodeId,
        attribute: input.attribute,
        text: input.text,
        lexicon: input.lexicon ?? kb.lexicon,
        stepIndex: input.stepIndex,
        observedAtMs: input.observedAtMs
      }),
    viewSequence: 0,
    observedAtMs: 1_000
  });
  const state = runStratifiedInference({ kb, workingMemory });
  const ctx = buildUnificationContext(state, workingMemory);

  const queryMatches = (query: string, attr?: string) => {
    const queryAtom =
      attr !== undefined
        ? atom("matches_query", v("n", "nodeId"), lit(attr), lit(query))
        : atom("matches_query", v("n", "nodeId"), lit(query));
    return unifyAtom(queryAtom, ctx);
  };

  const refsFor = (query: string, attr = "label"): string[] =>
    queryMatches(query, attr)
      .map((m) => (m.bindings.n?.kind === "nodeId" ? workingMemory.resolveRef(m.bindings.n.nodeId) : undefined))
      .filter((ref): ref is string => ref !== undefined)
      .sort();

  const refsAnyAttr = (query: string): string[] =>
    queryMatches(query)
      .map((m) => (m.bindings.n?.kind === "nodeId" ? workingMemory.resolveRef(m.bindings.n.nodeId) : undefined))
      .filter((ref): ref is string => ref !== undefined)
      .sort();

  return { queryMatches, refsFor, refsAnyAttr };
}

function directionOf(phrase: string) {
  const analyzed = analyzeText(phrase);
  return inferSortDirection(analyzed.tokens, analyzed.lemmas);
}

function directedQueryOf(phrase: string) {
  const analyzed = analyzeText(phrase);
  return extractDirectedOptionQuery(analyzed.tokens, analyzed.lemmas);
}

describe("option-match direction inference and canonical equivalence", () => {
  it("infers explicit ascending and descending polarity across equivalent phrasings", () => {
    const ascPhrases = [
      "Price ascending",
      "Sorting, Price ascending",
      "Price (asc)",
      "Price: Low to High",
      "Price: Low - High",
      "Price: lowest first",
      "Lowest Total Price",
      "Cheapest Price",
      "Size: Smallest",
      "Date: Oldest first",
      "Date: Oldest to Newest",
      "Size: Smallest to Largest",
      "Price: Cheapest to Most Expensive",
      "Price: Least Expensive",
      "Title: A to Z",
      "Title (A-Z)",
      "Title: AZ"
    ];
    for (const phrase of ascPhrases) expect(directionOf(phrase), phrase).toBe("asc");

    const descPhrases = [
      "Price descending",
      "Sorting, Price descending",
      "Price (desc)",
      "Price: High to Low",
      "Price: High - Low",
      "Price: highest first",
      "Highest Total Price",
      "Price: Most Expensive",
      "Size: Largest",
      "Date: Newest first",
      "Date: Newest to Oldest",
      "Size: Largest to Smallest",
      "Price: Most Expensive to Cheapest",
      "Title: Z to A",
      "Title (Z-A)",
      "Title: ZA"
    ];
    for (const phrase of descPhrases) expect(directionOf(phrase), phrase).toBe("desc");

    const neutralOrAmbiguous = [
      "Price",
      "Sorting, Price",
      "Old Price: 10",
      "New Price: 10",
      "Low Price",
      "High Price",
      "Ascending / Descending",
      "Price: Lowest (descending)",
      "Price: Highest (ascending)",
      "Title: A to Z (descending)",
      "Title: Z to A (ascending)",
      "Cheapest High Price",
      "Smallest High Price",
      "Largest Low Price"
    ];
    for (const phrase of neutralOrAmbiguous) expect(directionOf(phrase), phrase).toBeNull();
  });

  it("extracts primary attribute + direction only for multi-word directed queries", () => {
    expect(directedQueryOf("Price: Low to High")).toEqual({
      primaryAttrs: ["price"],
      direction: "asc",
      canon: ["price", "low", "to", "high"]
    });
    expect(directedQueryOf("Price: lowest first")).toEqual({
      primaryAttrs: ["price"],
      direction: "asc",
      canon: ["price", "low", "first"]
    });
    expect(directedQueryOf("Sorting, Price ascending")).toEqual({
      primaryAttrs: ["price"],
      direction: "asc",
      canon: ["sort", "price", "asc"]
    });
    expect(directedQueryOf("Price: High to Low")).toEqual({
      primaryAttrs: ["price"],
      direction: "desc",
      canon: ["price", "high", "to", "low"]
    });
    expect(directedQueryOf("Date: Newest first")).toEqual({
      primaryAttrs: ["date"],
      direction: "desc",
      canon: ["date", "new", "first"]
    });
    expect(directedQueryOf("Shipping Price: Low to High")).toEqual({
      primaryAttrs: ["ship", "price"],
      direction: "asc",
      canon: ["ship", "price", "low", "to", "high"]
    });

    // Single-word and attribute-less queries must never trigger directed matching.
    for (const blocked of [
      "Ascending",
      "Descending",
      "Lowest",
      "Highest",
      "Cheapest",
      "Newest",
      "Oldest",
      "Price",
      "Low to High",
      "High to Low",
      "Most Expensive",
      "Least Expensive",
      "A to Z",
      "Z to A",
      "Sort ascending",
      "Order descending"
    ]) {
      expect(directedQueryOf(blocked), blocked).toBeNull();
    }
  });

  it("matches bidirectional Low-to-High / High-to-Low and ascending / descending phrasings", () => {
    const ascView = createHarness([
      { ref: "sel-price-asc", attributes: { role: "control", label: "Sorting, Price ascending", value: "Price ascending" }, actions: ["activate"] },
      { ref: "sel-price-desc", attributes: { role: "control", label: "Sorting, Price descending", value: "Price descending" }, actions: ["activate"] },
      { ref: "sel-name-asc", attributes: { role: "control", label: "Sorting, Name ascending", value: "Name ascending" }, actions: ["activate"] },
      { ref: "sel-date-asc", attributes: { role: "control", label: "Date ascending", value: "Date ascending" }, actions: ["activate"] },
      { ref: "sel-price-only", attributes: { role: "control", label: "Price", value: "Price" }, actions: ["activate"] },
      { ref: "sel-old-price", attributes: { role: "text", label: "Old Price: 19", value: "Old Price: 19" } },
      { ref: "sel-new-price", attributes: { role: "text", label: "New Price: 12", value: "New Price: 12" } }
    ]);

    const lowToHighLabel = ascView.queryMatches("Price: Low to High", "label");
    expect(lowToHighLabel).toHaveLength(1);
    expect(lowToHighLabel[0]?.matchStrengths).toEqual([0.9]);
    expect(ascView.refsFor("Price: Low to High", "label")).toEqual(["sel-price-asc"]);
    expect(ascView.refsFor("Price: Low to High", "value")).toEqual(["sel-price-asc"]);
    expect(ascView.refsFor("Price: lowest first", "label")).toEqual(["sel-price-asc"]);
    expect(ascView.refsFor("Price: High to Low", "label")).toEqual(["sel-price-desc"]);
    expect(ascView.refsFor("Price: High to Low", "value")).toEqual(["sel-price-desc"]);
    expect(ascView.refsFor("Price: highest first", "label")).toEqual(["sel-price-desc"]);

    // Reverse direction: query uses ascending/descending, live options use Low to High / Lowest Total Price.
    const reverseView = createHarness([
      { ref: "opt-l2h", attributes: { role: "option", label: "Price: Low to High" }, actions: ["activate"] },
      { ref: "opt-h2l", attributes: { role: "option", label: "Price: High to Low" }, actions: ["activate"] },
      { ref: "opt-lowest-total", attributes: { role: "option", label: "Lowest Total Price" }, actions: ["activate"] },
      { ref: "opt-highest-total", attributes: { role: "option", label: "Highest Total Price" }, actions: ["activate"] },
      { ref: "opt-date-desc", attributes: { role: "option", label: "Date: Newest first" }, actions: ["activate"] }
    ]);

    expect(reverseView.refsFor("Price ascending")).toEqual(["opt-l2h", "opt-lowest-total"]);
    expect(reverseView.refsFor("Sorting, Price ascending")).toEqual(["opt-l2h", "opt-lowest-total"]);
    expect(reverseView.refsFor("Price descending")).toEqual(["opt-h2l", "opt-highest-total"]);
    expect(reverseView.refsFor("Sorting, Price descending")).toEqual(["opt-h2l", "opt-highest-total"]);
  });

  it("matches extra candidate tokens such as Lowest Total Price in Stage 2 while rejecting opposite polarity", () => {
    const view = createHarness([
      { ref: "opt-lowest-total", attributes: { role: "option", label: "Lowest Total Price", value: "Lowest Total Price" }, actions: ["activate"] },
      { ref: "opt-highest-total", attributes: { role: "option", label: "Highest Total Price", value: "Highest Total Price" }, actions: ["activate"] },
      { ref: "opt-total-only", attributes: { role: "option", label: "Total Price", value: "Total Price" }, actions: ["activate"] },
      { ref: "opt-name-asc", attributes: { role: "option", label: "Name ascending", value: "Name ascending" }, actions: ["activate"] }
    ]);

    // "Price: lowest first" misses Stage 1 ("first" absent) and matches "Lowest Total Price" in Stage 2 (0.9).
    const lowestFirstHits = view.queryMatches("Price: lowest first", "label");
    expect(lowestFirstHits).toHaveLength(1);
    expect(lowestFirstHits[0]?.matchStrengths).toEqual([0.9]);
    expect(view.refsFor("Price: lowest first", "label")).toEqual(["opt-lowest-total"]);
    expect(view.refsFor("Price: lowest first", "value")).toEqual(["opt-lowest-total"]);

    // "Price: Low to High" and "Price ascending" also match "Lowest Total Price" cleanly.
    expect(view.refsFor("Price: Low to High", "label")).toEqual(["opt-lowest-total"]);
    expect(view.refsFor("Price ascending", "label")).toEqual(["opt-lowest-total"]);

    // Opposite direction queries match only "Highest Total Price".
    expect(view.refsFor("Price: highest first", "label")).toEqual(["opt-highest-total"]);
    expect(view.refsFor("Price: High to Low", "label")).toEqual(["opt-highest-total"]);
    expect(view.refsFor("Price descending", "label")).toEqual(["opt-highest-total"]);
  });

  it("generalizes across date, title, rating, size, and expensive phrasings with strict safety", () => {
    const view = createHarness([
      { ref: "date-desc", attributes: { role: "option", label: "Date descending" }, actions: ["activate"] },
      { ref: "date-asc", attributes: { role: "option", label: "Date ascending" }, actions: ["activate"] },
      { ref: "date-new-old", attributes: { role: "option", label: "Date: New to Old" }, actions: ["activate"] },
      { ref: "date-old-new", attributes: { role: "option", label: "Date: Old to New" }, actions: ["activate"] },
      { ref: "title-asc", attributes: { role: "option", label: "Title ascending" }, actions: ["activate"] },
      { ref: "title-desc", attributes: { role: "option", label: "Title descending" }, actions: ["activate"] },
      { ref: "rating-high", attributes: { role: "option", label: "Highest Rated" }, actions: ["activate"] },
      { ref: "rating-low", attributes: { role: "option", label: "Lowest Rated" }, actions: ["activate"] },
      { ref: "size-small", attributes: { role: "option", label: "Smallest Size" }, actions: ["activate"] },
      { ref: "size-large", attributes: { role: "option", label: "Largest Size" }, actions: ["activate"] },
      { ref: "price-most-exp", attributes: { role: "option", label: "Price: Most Expensive" }, actions: ["activate"] },
      { ref: "price-least-exp", attributes: { role: "option", label: "Price: Least Expensive" }, actions: ["activate"] },
      { ref: "ship-price-asc", attributes: { role: "option", label: "Shipping Price ascending" }, actions: ["activate"] },
      { ref: "ship-price-desc", attributes: { role: "option", label: "Shipping Price descending" }, actions: ["activate"] }
    ]);

    expect(view.refsFor("Date: Newest first")).toEqual(["date-desc", "date-new-old"]);
    expect(view.refsFor("Date: Oldest first")).toEqual(["date-asc", "date-old-new"]);
    expect(view.refsFor("Title: A to Z")).toEqual(["title-asc"]);
    expect(view.refsFor("Title: Z to A")).toEqual(["title-desc"]);
    expect(view.refsFor("Rating: High to Low")).toEqual(["rating-high"]);
    expect(view.refsFor("Rating: Low to High")).toEqual(["rating-low"]);
    expect(view.refsFor("Size: Smallest to Largest")).toEqual(["size-small"]);
    expect(view.refsFor("Size: Largest to Smallest")).toEqual(["size-large"]);
    expect(view.refsFor("Price: High to Low")).toEqual(["price-most-exp", "ship-price-desc"]);
    expect(view.refsFor("Price: Low to High")).toEqual(["price-least-exp", "ship-price-asc"]);

    // Multi-word primary attribute requires all primary attribute tokens.
    expect(view.refsFor("Shipping Price: Low to High")).toEqual(["ship-price-asc"]);
    expect(view.refsFor("Shipping Price: High to Low")).toEqual(["ship-price-desc"]);

    // Single-word queries must never trigger directed equivalence across unrelated direction synonyms.
    expect(view.refsFor("Newest")).toEqual(["date-new-old"]);
    expect(view.refsFor("Newest")).not.toContain("date-desc");
    expect(view.refsFor("Oldest")).toEqual(["date-old-new"]);
    expect(view.refsFor("Oldest")).not.toContain("date-asc");
    expect(view.refsFor("Cheapest")).toEqual([]);
    expect(view.refsFor("Highest")).toEqual(["rating-high"]);
    expect(view.refsFor("Lowest")).toEqual(["rating-low"]);
  });

  it("blocks opposite-direction Stage 1 traps, cross-attribute leakage, and honors KB equivalents", () => {
    const view = createHarness(
      [
        {
          ref: "trap-h2l-superlative",
          attributes: { role: "option", label: "Price: Highest to Lowest" },
          actions: ["activate"]
        },
        {
          ref: "trap-cross-attr",
          attributes: { role: "control", label: "Price descending", hint: "Name ascending" },
          actions: ["activate"]
        },
        {
          ref: "good-multi-attr",
          attributes: { role: "control", label: "Sorting, Price ascending", value: "Price ascending" },
          actions: ["activate"]
        },
        {
          ref: "cost-asc",
          attributes: { role: "option", label: "Cost ascending" },
          actions: ["activate"]
        },
        {
          ref: "cost-desc",
          attributes: { role: "option", label: "Cost descending" },
          actions: ["activate"]
        }
      ],
      [
        {
          id: "test.equiv.price_cost",
          predicate: "equivalent_to",
          args: [lit("price"), lit("cost")],
          layer: "l2_environment",
          evidenceGrade: "validated"
        }
      ]
    );

    // "Price: lowest" must NOT match "Price: Highest to Lowest" even though both contain "price" and "lowest".
    expect(view.refsFor("Price: lowest")).not.toContain("trap-h2l-superlative");
    expect(view.refsFor("Price: lowest")).toEqual(["cost-asc", "good-multi-attr"]);

    // 2-arg matches_query must not combine "Price" from label with "ascending" from hint.
    expect(view.refsAnyAttr("Price: Low to High")).toEqual(["cost-asc", "good-multi-attr"]);
    expect(view.refsAnyAttr("Price: Low to High")).not.toContain("trap-cross-attr");

    // Exact canonical match ("Price: Highest to Lowest") takes precedence when present.
    expect(view.refsAnyAttr("Price: High to Low")).toEqual(["trap-h2l-superlative"]);

    // Without an exact canonical match, directed equivalence matches cost-desc and trap-cross-attr (whose label is "Price descending").
    const descFallbackView = createHarness(
      [
        {
          ref: "trap-cross-attr",
          attributes: { role: "control", label: "Price descending", hint: "Name ascending" },
          actions: ["activate"]
        },
        {
          ref: "good-multi-attr",
          attributes: { role: "control", label: "Sorting, Price ascending", value: "Price ascending" },
          actions: ["activate"]
        },
        {
          ref: "cost-asc",
          attributes: { role: "option", label: "Cost ascending" },
          actions: ["activate"]
        },
        {
          ref: "cost-desc",
          attributes: { role: "option", label: "Cost descending" },
          actions: ["activate"]
        }
      ],
      [
        {
          id: "test.equiv.price_cost",
          predicate: "equivalent_to",
          args: [lit("price"), lit("cost")],
          layer: "l2_environment",
          evidenceGrade: "validated"
        }
      ]
    );
    expect(descFallbackView.refsAnyAttr("Price: High to Low")).toEqual(["cost-desc", "trap-cross-attr"]);
    expect(descFallbackView.refsAnyAttr("Price: High to Low")).not.toContain("good-multi-attr");
    expect(descFallbackView.refsAnyAttr("Price: High to Low")).not.toContain("cost-asc");
  });
});
