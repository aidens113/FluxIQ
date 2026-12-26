import { performance } from "node:perf_hooks";
import { describe, expect, it } from "vitest";
import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
import type {
  ConceptLexiconEntry,
  KnowledgePack,
  LexiconPartOfSpeech
} from "@fluxiq/contracts/connections";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { SHARED_BENCHMARK_ENVIRONMENT } from "../../benchmarks/index.ts";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { buildNodeWsdContextMap, runSymbolicBenchmarkLoop } from "../index.ts";

function makeWordNetNoiseEntries(
  surfaceWord: string,
  definitions: readonly {
    readonly slug: string;
    readonly pos: LexiconPartOfSpeech;
    readonly synonyms: readonly string[];
  }[]
): ConceptLexiconEntry[] {
  return definitions.map((def, index) => ({
    id: `l1.wn.${surfaceWord}.${def.pos.slice(0, 1)}.${String(index + 1).padStart(2, "0")}`,
    concept: `wn_${surfaceWord}_${def.slug}`,
    surfaceForms: [surfaceWord],
    synonyms: [...def.synonyms],
    polarity: "neutral",
    partOfSpeech: def.pos,
    layer: "l1_global",
    evidenceGrade: "linguistic_hypothesis",
    matchWeight: 1,
    source: "wordnet-3.1",
    license: "CC-BY-4.0"
  }));
}

function makeCuratedSense(input: {
  readonly id: string;
  readonly concept: string;
  readonly surfaceForms: readonly string[];
  readonly synonyms: readonly string[];
  readonly pos: LexiconPartOfSpeech;
}): ConceptLexiconEntry {
  return {
    id: input.id,
    concept: input.concept,
    surfaceForms: [...input.surfaceForms],
    synonyms: [...input.synonyms],
    polarity: "positive",
    partOfSpeech: input.pos,
    layer: "l1_global",
    evidenceGrade: "linguistic_hypothesis",
    matchWeight: 1,
    source: "oewn-curated"
  };
}

function makePack(lexicon: readonly ConceptLexiconEntry[]): KnowledgePack {
  const payload = {
    schemaVersion: "1.0.0" as const,
    id: "test.planner.session-wsd",
    version: "0.1.0",
    name: "Session WSD Regression Pack",
    layer: "l2_environment" as const,
    dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id],
    facts: [],
    lexicon: [...lexicon],
    rules: []
  };
  return {
    ...payload,
    digest: computeKnowledgePackDigest(payload)
  };
}

function phraseConceptsForRef(
  step: ReturnType<typeof runSymbolicBenchmarkLoop>["steps"][number],
  targetRef: string
): readonly string[] {
  const concepts: string[] = [];
  for (const obs of step.workingMemory.observationsByPredicate.get("phrase_concept") ?? []) {
    if (obs.nodeId === undefined) continue;
    if (step.workingMemory.resolveRef(obs.nodeId) !== targetRef) continue;
    const conceptArg = obs.args[1];
    if (conceptArg?.kind === "literal" && typeof conceptArg.value === "string") {
      concepts.push(conceptArg.value);
    }
  }
  return concepts;
}

describe("planner/session context-aware WSD activation", () => {
  it("disambiguates polysemous terms using node role, offered actions, and container co-occurring concepts inside a real session step", () => {
    const lexicon: ConceptLexiconEntry[] = [
      // Place noisy dictionary entries BEFORE curated senses to prove ranking is context-driven.
      ...makeWordNetNoiseEntries("order", [
        { slug: "monastic", pos: "noun", synonyms: ["monastery", "abbey"] },
        { slug: "taxonomic", pos: "noun", synonyms: ["taxon", "phylum"] },
        { slug: "architectural", pos: "noun", synonyms: ["doric", "ionic"] },
        { slug: "court_decree", pos: "noun", synonyms: ["decree", "edict"] }
      ]),
      makeCuratedSense({
        id: "l1.lex.place_order",
        concept: "place_order",
        surfaceForms: ["order", "place order"],
        synonyms: ["purchase", "checkout", "buy"],
        pos: "verb"
      }),
      makeCuratedSense({
        id: "l1.lex.sort_order",
        concept: "sort_order",
        surfaceForms: ["order", "sort order"],
        synonyms: ["ascending", "descending", "rank"],
        pos: "noun"
      }),
      ...makeWordNetNoiseEntries("charge", [
        { slug: "criminal_indictment", pos: "noun", synonyms: ["indictment", "felony"] },
        { slug: "cavalry_rush", pos: "verb", synonyms: ["cavalry", "stampede"] },
        { slug: "heraldic_emblem", pos: "noun", synonyms: ["shield", "crest"] },
        { slug: "explosive_powder", pos: "noun", synonyms: ["gunpowder", "blast"] }
      ]),
      makeCuratedSense({
        id: "l1.lex.billing_charge",
        concept: "billing_charge",
        surfaceForms: ["charge", "service charge"],
        synonyms: ["fee", "payment", "invoice", "cost"],
        pos: "noun"
      }),
      makeCuratedSense({
        id: "l1.lex.battery_charge",
        concept: "battery_charge",
        surfaceForms: ["charge", "battery charge"],
        synonyms: ["battery", "voltage", "power"],
        pos: "noun"
      })
    ];

    const view: EnvironmentView = {
      settled: true,
      nodes: [
        {
          ref: "checkout-panel",
          attributes: { role: "container", label: "Cart Checkout Purchase" },
          children: [
            {
              ref: "order-btn",
              attributes: { role: "control", label: "Order" },
              actions: ["activate"]
            }
          ]
        },
        {
          ref: "sort-panel",
          attributes: { role: "container", label: "Ascending Descending Rank" },
          children: [
            {
              ref: "order-lbl",
              attributes: { role: "label", label: "Order" }
            }
          ]
        },
        {
          ref: "billing-panel",
          attributes: { role: "container", label: "Invoice Payment Fee" },
          children: [
            {
              ref: "charge-billing",
              attributes: { role: "metric", label: "Charge" }
            }
          ]
        },
        {
          ref: "power-panel",
          attributes: { role: "container", label: "Battery Voltage Power" },
          children: [
            {
              ref: "charge-battery",
              attributes: { role: "status", label: "Charge" }
            }
          ]
        }
      ]
    };

    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, makePack(lexicon)]);
    const result = runSymbolicBenchmarkLoop({
      environment: SHARED_BENCHMARK_ENVIRONMENT,
      kb,
      goal: { id: "g-wsd", kind: "achieve_facts", facts: [] },
      world: {
        currentView: () => view,
        execute: () => ({ ok: true })
      },
      maxCycleSafeSteps: 1
    });

    const step = result.steps[0];
    expect(step).toBeDefined();

    const orderButtonConcepts = phraseConceptsForRef(step!, "order-btn");
    expect(orderButtonConcepts[0]).toBe("place_order");
    expect(orderButtonConcepts.some((c) => c.startsWith("wn_"))).toBe(false);

    const orderLabelConcepts = phraseConceptsForRef(step!, "order-lbl");
    expect(orderLabelConcepts[0]).toBe("sort_order");
    expect(orderLabelConcepts.some((c) => c.startsWith("wn_"))).toBe(false);

    const billingConcepts = phraseConceptsForRef(step!, "charge-billing");
    expect(billingConcepts[0]).toBe("billing_charge");
    expect(billingConcepts.some((c) => c.startsWith("wn_"))).toBe(false);

    const batteryConcepts = phraseConceptsForRef(step!, "charge-battery");
    expect(batteryConcepts[0]).toBe("battery_charge");
    expect(batteryConcepts.some((c) => c.startsWith("wn_"))).toBe(false);
  });

  it("shares one bounded deterministic coOccurringConcepts array across a 500-sibling parent in O(N)", () => {
    const siblingCount = 500;
    const children = Array.from({ length: siblingCount }, (_, index) => ({
      ref: `row-${index}`,
      attributes: {
        role: "record",
        label: `Catalog Entry alpha${index} unique${index} sharedterm`
      }
    }));
    const view: EnvironmentView = {
      settled: true,
      nodes: [
        {
          ref: "big-container",
          attributes: { role: "container", label: "Primary Inventory Grid" },
          children
        }
      ]
    };

    const started = performance.now();
    const contexts = buildNodeWsdContextMap(SHARED_BENCHMARK_ENVIRONMENT, view, []);
    const elapsedMs = performance.now() - started;

    expect(contexts.size).toBe(siblingCount + 1);
    expect(elapsedMs).toBeLessThan(250);

    const childContexts = [...contexts.entries()].filter(([, ctx]) => ctx.role === "record");
    expect(childContexts).toHaveLength(siblingCount);

    const firstRef = childContexts[0]![1].coOccurringConcepts;
    expect(firstRef.length).toBeLessThanOrEqual(32);
    expect(firstRef).toContain("primary");
    expect(firstRef).toContain("inventory");
    expect(firstRef).toContain("grid");
    expect(firstRef).toContain("sharedterm");
    expect(firstRef).toEqual([...firstRef].sort());

    for (const [, ctx] of childContexts) {
      expect(ctx.coOccurringConcepts).toBe(firstRef);
    }
  });
});
