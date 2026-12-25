import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  computeKnowledgePackDigest,
  type ConceptLexiconEntry,
  type ConditionClause,
  type FactAtom,
  type FactTerm,
  type GoalSpec,
  type KnowledgePack
} from "@fluxiq/contracts/connections";
import {
  AUTH_PORTAL_VALID_PASSCODE,
  SyntheticWorld,
  createAuthDetourPortalBenchmark,
  createCatalogStoreABenchmark,
  createCatalogStoreBBenchmark,
  createFormSubmissionBenchmark,
  createPaginatedDirectoryBenchmark
} from "../../../../../../runtime/connections/benchmarks/index.ts";
import {
  groundAttributeText,
  matchLexicon
} from "../../../../../../runtime/connections/grounding/index.ts";
import { runSymbolicSliceLoop } from "../../../../../../runtime/connections/index.ts";
import type { KBQueryProvider } from "../../../../../../runtime/connections/knowledge-base/index.ts";
import { buildSharedBenchmarkDomainPack } from "../../../../../../runtime/connections/planner/tests/shared-l2-pack.ts";
import {
  createFxkmKbQueryProvider,
  openLayeredModelDatabase,
  writeKnowledgePackToModelDb
} from "../index.ts";

const SYNTHETIC_LEXICON_SIZE = 50_000;
const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const GLOBAL_FXKM_PATH = resolve(THIS_DIR, "../../../../../../../../../.fluxiq/models/global-model.fxkm");
const tempDirs: string[] = [];

async function createTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "fluxiq-fxkm-live-perf-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

function lit(value: string | number | boolean | null): FactTerm {
  return { kind: "literal", value };
}

function v(name: string, valueType?: string): FactTerm {
  return valueType !== undefined
    ? { kind: "variable", name, valueType }
    : { kind: "variable", name };
}

function atom(predicate: string, ...args: FactTerm[]): FactAtom {
  return { predicate, args };
}

function whenClause(factAtom: FactAtom): ConditionClause {
  return { atom: factAtom };
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] ?? 0;
  return ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

/**
 * Generates a deterministic 50,000-entry realistic lexicon with stopwords, multi-word phrases,
 * synonyms, polysemous UI words, and domain-neutral WordNet-style noise entries.
 */
function buildSyntheticLexicon(size: number): ConceptLexiconEntry[] {
  const entries: ConceptLexiconEntry[] = [];
  const commonVerbs = ["add", "open", "close", "save", "order", "run", "back", "check", "select", "remove"];
  const commonPreps = ["to", "in", "on", "of", "for", "with", "from", "by"];
  const nouns = [
    "record",
    "entry",
    "item",
    "panel",
    "dialog",
    "status",
    "metric",
    "queue",
    "ticket",
    "report",
    "bundle",
    "vessel",
    "ledger",
    "filter",
    "token",
    "branch",
    "module",
    "vessel",
    "anchor",
    "signal"
  ];

  // Include a few curated hits that should always match reliably.
  entries.push(
    {
      id: "l1.lex.add_to_cart",
      concept: "add_to_cart",
      surfaceForms: ["add to cart", "add to bag"],
      synonyms: ["order now", "add to basket"],
      polarity: "positive",
      partOfSpeech: "phrase",
      layer: "l1_global",
      evidenceGrade: "validated",
      matchWeight: 1,
      source: "oewn-curated"
    },
    {
      id: "l1.lex.available",
      concept: "available",
      surfaceForms: ["in stock", "available"],
      synonyms: ["ready to ship"],
      polarity: "positive",
      partOfSpeech: "adjective",
      layer: "l1_global",
      evidenceGrade: "validated",
      matchWeight: 1,
      source: "oewn-curated"
    },
    {
      id: "l1.lex.unavailable",
      concept: "unavailable",
      surfaceForms: ["out of stock", "sold out"],
      negatesConcepts: ["available"],
      polarity: "negative",
      partOfSpeech: "adjective",
      layer: "l1_global",
      evidenceGrade: "validated",
      matchWeight: 1,
      source: "oewn-curated"
    },
    {
      id: "l1.lex.currency.usd",
      concept: "USD",
      surfaceForms: ["$", "usd"],
      polarity: "neutral",
      partOfSpeech: "symbol",
      layer: "l1_global",
      evidenceGrade: "observed_fact",
      matchWeight: 1,
      source: "oewn-curated"
    }
  );

  for (let index = entries.length; index < size; index += 1) {
    const bucket = index % 40;
    const noun = nouns[index % nouns.length] ?? "item";
    const verb = commonVerbs[index % commonVerbs.length] ?? "check";
    const prep = commonPreps[index % commonPreps.length] ?? "to";
    const stem = `lexterm${String(index)}`;
    const surfaceForms =
      bucket < 2
        ? [verb, `${verb} ${prep} ${stem}`]
        : bucket < 12
          ? [`${verb} ${prep} ${noun} ${stem}`, stem]
          : [`${noun} ${stem}`];
    const synonyms = [`syn${String(index)}`, `${noun} alt${String(index % 500)}`];

    entries.push({
      id: `l1.wn.synth.${String(index)}`,
      concept: `wn_synth_${String(index)}`,
      surfaceForms,
      synonyms,
      polarity: "neutral",
      partOfSpeech: bucket % 3 === 0 ? "verb" : "noun",
      layer: "l1_global",
      evidenceGrade: "linguistic_hypothesis",
      matchWeight: 1,
      source: "wordnet-3.1",
      license: "CC-BY-4.0"
    });
  }

  return entries;
}

describe("connections fast grounding & live FXKM performance", () => {
  it("benchmarks matchLexicon and createFxkmKbQueryProvider over a 50,000-entry lexicon", async () => {
    const lexicon = buildSyntheticLexicon(SYNTHETIC_LEXICON_SIZE);
    const probes = [
      "Add mug to cart",
      "Not in stock",
      "Order now",
      "Sold out",
      "Close dialog panel",
      "Save changes to draft",
      "Run workflow task",
      "Back to previous view"
    ];

    // Cold call initializes WeakMap phrase cache + inverted index once.
    const coldStart = performance.now();
    const coldFirst = matchLexicon(probes[0] ?? "", lexicon);
    const coldMs = performance.now() - coldStart;
    expect(coldFirst.some((hit) => hit.concept === "add_to_cart")).toBe(true);

    // Warm calls across realistic attribute strings.
    const warmMatchTimes: number[] = [];
    for (let round = 0; round < 5; round += 1) {
      for (const probe of probes) {
        const start = performance.now();
        matchLexicon(probe, lexicon);
        warmMatchTimes.push(performance.now() - start);
      }
    }
    const warmMatchMedianMs = median(warmMatchTimes);

    // Verify groundAttributeText stays fast on the same 50k lexicon.
    const warmGroundStart = performance.now();
    const grounded = groundAttributeText({
      nodeId: "n1",
      attribute: "label",
      text: "Add mug to cart ($24.99)",
      lexicon
    });
    const warmGroundMs = performance.now() - warmGroundStart;
    expect(grounded.some((obs) => obs.predicate === "phrase_concept")).toBe(true);
    expect(grounded.some((obs) => obs.predicate === "parsed_currency")).toBe(true);

    // Build a real 50k-lexicon .fxkm database and benchmark materializeWorkingSet.
    const dir = await createTempDir();
    const globalPath = join(dir, "synth-50k.fxkm");
    const envPath = join(dir, "shared-l2.fxkm");
    const basePack: Omit<KnowledgePack, "digest"> = {
      schemaVersion: "1.0.0",
      id: "bench.synth.50k",
      version: "1.0.0",
      name: "Synthetic 50k Lexicon Pack",
      layer: "l1_global",
      facts: [
        {
          id: "l1.fact.currency.usd",
          predicate: "currency_kind",
          args: [lit("USD")],
          layer: "l1_global",
          evidenceGrade: "observed_fact"
        }
      ],
      lexicon,
      rules: []
    };
    const synthPack: KnowledgePack = {
      ...basePack,
      digest: computeKnowledgePackDigest(basePack)
    };

    await Promise.all([
      writeKnowledgePackToModelDb({ filePath: globalPath, pack: synthPack, bulkMode: true }),
      writeKnowledgePackToModelDb({ filePath: envPath, pack: buildSharedBenchmarkDomainPack() })
    ]);

    const layered = await openLayeredModelDatabase({ globalPath, envPaths: [envPath] });
    const provider = createFxkmKbQueryProvider(layered);
    const scenario = createCatalogStoreABenchmark();
    const catalogGoal: GoalSpec = {
      id: "purchase-cheapest-available-drinkware",
      kind: "achieve_facts",
      facts: [whenClause(atom("workflow_status", lit("completed")))],
      constraints: [{ field: "available", operator: "eq", value: lit(true) }],
      select: { targetVar: "item", orderBy: "price", direction: "asc" }
    };

    try {
      const matInput = {
        environment: scenario.environment,
        viewNodeTexts: [
          { nodeId: "r1", attribute: "label", text: "Ceramic Mug" },
          { nodeId: "r2", attribute: "label", text: "Add to cart" },
          { nodeId: "r3", attribute: "status", text: "In stock" },
          { nodeId: "r4", attribute: "price", text: "$12.50" },
          { nodeId: "r5", attribute: "label", text: "Sold out" },
          { nodeId: "r6", attribute: "label", text: "Order now" },
          { nodeId: "r7", attribute: "label", text: "Close dialog" },
          { nodeId: "r8", attribute: "label", text: "Save changes" }
        ],
        offeredActions: ["activate", "commit_order"],
        viewContextValues: ["catalog", "store_a"],
        goal: catalogGoal,
        budget: { maxAdvisoryFacts: 0, maxActivationHops: 0 }
      };

      const coldMatStart = performance.now();
      const firstSlice = await provider.materializeWorkingSet(matInput);
      const coldMatMs = performance.now() - coldMatStart;

      const warmMatTimes: number[] = [];
      for (let sample = 0; sample < 20; sample += 1) {
        const start = performance.now();
        await provider.materializeWorkingSet(matInput);
        warmMatTimes.push(performance.now() - start);
      }
      const warmMatMedianMs = median(warmMatTimes);

      console.info(
        JSON.stringify({
          bench: "synthetic-50k",
          lexiconSize: SYNTHETIC_LEXICON_SIZE,
          coldMatchMs: Number(coldMs.toFixed(2)),
          warmMatchMedianMs: Number(warmMatchMedianMs.toFixed(3)),
          warmGroundMs: Number(warmGroundMs.toFixed(3)),
          coldMatMs: Number(coldMatMs.toFixed(2)),
          warmMatMedianMs: Number(warmMatMedianMs.toFixed(3)),
          sliceLexiconSize: firstSlice.kb.lexicon.length,
          sliceFactSize: firstSlice.kb.facts.length
        })
      );

      expect(warmMatchMedianMs).toBeLessThan(1);
      expect(warmMatMedianMs).toBeLessThan(5);
    } finally {
      await provider.close();
      await layered.close();
    }
  });

  it("measures live 5-env wall time and per-step latency on .fluxiq/models/global-model.fxkm when present", async () => {
    if (!existsSync(GLOBAL_FXKM_PATH)) {
      console.info("live-fxkm benchmark skipped: .fluxiq/models/global-model.fxkm not present");
      return;
    }

    const dir = await createTempDir();
    const envPath = join(dir, "shared-l2.fxkm");
    const sharedL2Base = buildSharedBenchmarkDomainPack();
    const sharedL2: KnowledgePack = {
      ...sharedL2Base,
      facts: [
        ...sharedL2Base.facts,
        {
          id: "l2.fact.alias.commit_order",
          predicate: "action_alias",
          args: [lit("commit_order"), lit("purchase")],
          layer: "l2_environment",
          evidenceGrade: "observed_fact"
        },
        {
          id: "l2.fact.risk.purchase",
          predicate: "action_risk",
          args: [lit("purchase"), lit("lasting"), lit("Irreversible transaction"), lit(true)],
          layer: "l2_environment",
          evidenceGrade: "observed_fact"
        }
      ]
    };
    await writeKnowledgePackToModelDb({ filePath: envPath, pack: sharedL2 });

    const layered = await openLayeredModelDatabase({
      globalPath: GLOBAL_FXKM_PATH,
      envPaths: [envPath]
    });
    const rawProvider = createFxkmKbQueryProvider(layered);
    const matTimes: number[] = [];
    const sliceLexSizes: number[] = [];
    const sliceFactSizes: number[] = [];
    let sampleSliceLex: readonly ConceptLexiconEntry[] = [];

    const timedProvider: KBQueryProvider = {
      epoch: () => rawProvider.epoch(),
      lookupExactFacts: (queries) => rawProvider.lookupExactFacts(queries),
      lookupExactActionRisk: (actions) => rawProvider.lookupExactActionRisk(actions),
      lookupRulesForIncrementalVerify: (rule) => rawProvider.lookupRulesForIncrementalVerify(rule),
      checkIsA: (child, ancestor) => rawProvider.checkIsA(child, ancestor),
      close: () => rawProvider.close(),
      materializeWorkingSet: async (input) => {
        const start = performance.now();
        const slice = await rawProvider.materializeWorkingSet(input);
        matTimes.push(performance.now() - start);
        sliceLexSizes.push(slice.kb.lexicon.length);
        sliceFactSizes.push(slice.kb.facts.length);
        if (slice.kb.lexicon.length > sampleSliceLex.length) sampleSliceLex = slice.kb.lexicon;
        return slice;
      }
    };

    try {
      const catalogGoal: GoalSpec = {
        id: "purchase-cheapest-available-drinkware",
        kind: "achieve_facts",
        facts: [whenClause(atom("workflow_status", lit("completed")))],
        constraints: [{ field: "available", operator: "eq", value: lit(true) }],
        select: { targetVar: "item", orderBy: "price", direction: "asc" }
      };
      const scenarios = [
        { scenario: createCatalogStoreABenchmark(), goal: catalogGoal, allowLasting: true },
        { scenario: createCatalogStoreBBenchmark(), goal: catalogGoal, allowLasting: true },
        {
          scenario: createAuthDetourPortalBenchmark(),
          goal: {
            id: "open-restricted-ledger",
            kind: "achieve_facts",
            facts: [whenClause(atom("node_attr", v("summary", "nodeId"), lit("status"), lit("verified")))],
            inputBindings: { targetQuery: "treasury ledger", passcode: AUTH_PORTAL_VALID_PASSCODE }
          } satisfies GoalSpec,
          allowLasting: false
        },
        {
          scenario: createFormSubmissionBenchmark(),
          goal: {
            id: "submit-dispatch-request",
            kind: "achieve_facts",
            facts: [whenClause(atom("node_attr", v("banner", "nodeId"), lit("status"), lit("confirmed")))],
            inputBindings: { requester: "Jordan Vance", department: "OPS-42", notes: "Deliver to dock B" }
          } satisfies GoalSpec,
          allowLasting: false
        },
        {
          scenario: createPaginatedDirectoryBenchmark(),
          goal: {
            id: "extract-and-triage-directory",
            kind: "sequence",
            steps: [
              { id: "extract-all-incidents", kind: "extract_data", fields: ["id", "label", "status", "category"] },
              {
                id: "triage-urgent-incident",
                kind: "achieve_facts",
                facts: [whenClause(atom("node_attr", v("banner", "nodeId"), lit("status"), lit("triaged")))],
                inputBindings: { targetQuery: "urgent" }
              }
            ]
          } satisfies GoalSpec,
          allowLasting: false
        }
      ];

      const stats = await layered.getStats();
      expect(await timedProvider.checkIsA("mug", "drinkware")).toBe(true);
      expect(await timedProvider.checkIsA("drinkware", "mug")).toBe(false);
      const probeSlice = await timedProvider.materializeWorkingSet({
        environment: createCatalogStoreABenchmark().environment,
        viewNodeTexts: [{ nodeId: "r1", attribute: "label", text: "Ceramic Mug" }],
        offeredActions: ["activate"],
        viewContextValues: ["catalog"],
        goal: catalogGoal,
        budget: { maxAdvisoryFacts: 0, maxActivationHops: 0 }
      });
      expect(probeSlice.kb.isSubtypeOf("mug", "product")).toBe(true);
      expect(probeSlice.isAtomComplete(atom("is_a", lit("mug"), lit("drinkware")))).toBe(true);
      const allStepDurationsMs: number[] = [];
      const perScenarioSummary: Array<{
        readonly id: string;
        readonly steps: number;
        readonly wallMs: number;
        readonly medianDecisionMs: number;
      }> = [];

      const totalStart = performance.now();
      for (const item of scenarios) {
        const world = new SyntheticWorld(item.scenario.environment, item.scenario.worldSpec);
        const scenarioStart = performance.now();
        const result = await runSymbolicSliceLoop({
          environment: item.scenario.environment,
          world,
          provider: timedProvider,
          goal: item.goal,
          budget: { maxAdvisoryFacts: 0, maxActivationHops: 0 },
          allowLasting: item.allowLasting
        });
        const scenarioWallMs = performance.now() - scenarioStart;

        expect(result.status, `scenario ${item.scenario.id} should achieve goal`).toBe("achieved");
        expect(world.currentScreen()).toBe(item.scenario.expectedFinalScreen);

        const stepCount = Math.max(1, result.steps.length);
        allStepDurationsMs.push(scenarioWallMs / stepCount);
        perScenarioSummary.push({
          id: item.scenario.id,
          steps: result.steps.length,
          wallMs: Number(scenarioWallMs.toFixed(2)),
          medianDecisionMs: Number(result.medianDecisionMs.toFixed(3))
        });
      }
      const totalWallMs = performance.now() - totalStart;

      let totalPhrases = 0;
      for (const e of sampleSliceLex) totalPhrases += e.surfaceForms.length + (e.synonyms?.length ?? 0);
      const tG0 = performance.now();
      for (let i = 0; i < 20; i += 1) {
        groundAttributeText({
          nodeId: "n1",
          attribute: "label",
          text: "Ceramic Mug Add to cart In stock $12.50",
          lexicon: sampleSliceLex
        });
      }
      const ground20Ms = performance.now() - tG0;
      console.info(
        JSON.stringify({
          bench: "live-global-model-fxkm",
          totalFacts: stats.totalFacts,
          totalLexicon: stats.totalLexicon,
          totalRules: stats.totalRules,
          total5EnvWallMs: Number(totalWallMs.toFixed(2)),
          perStepWallMedianMs: Number(median(allStepDurationsMs).toFixed(2)),
          materializeCalls: matTimes.length,
          materializeTotalMs: Number(matTimes.reduce((sum, val) => sum + val, 0).toFixed(2)),
          materializeMedianMs: Number(median(matTimes).toFixed(2)),
          materializeMaxMs: Number(Math.max(0, ...matTimes).toFixed(2)),
          avgSliceLexicon: Number((sliceLexSizes.reduce((sum, val) => sum + val, 0) / Math.max(1, sliceLexSizes.length)).toFixed(1)),
          maxSliceLexicon: Math.max(0, ...sliceLexSizes),
          maxSliceFacts: Math.max(0, ...sliceFactSizes),
          sampleLexCount: sampleSliceLex.length,
          sampleLexTotalPhrases: totalPhrases,
          ground20AttrsMs: Number(ground20Ms.toFixed(2)),
          scenarios: perScenarioSummary
        })
      );
      expect(Math.max(0, ...sliceFactSizes)).toBeLessThan(1500);
      expect(median(matTimes)).toBeLessThan(6);
    } finally {
      await timedProvider.close();
      await layered.close();
    }
  });
});
