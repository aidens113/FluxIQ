import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { afterEach, describe, expect, it } from "vitest";
import {
  computeKnowledgePackDigest,
  inspectorGraphSnapshotSchema,
  type ConceptLexiconEntry,
  type ConditionClause,
  type ConnectionRule,
  type FactAtom,
  type FactTerm,
  type GoalSpec,
  type KnowledgeFact,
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
import { FLUXIQ_GLOBAL_MODEL_V1 } from "../../../../../../runtime/connections/global-model/index.ts";
import {
  runSymbolicSliceLoop
} from "../../../../../../runtime/connections/index.ts";
import { buildSharedBenchmarkDomainPack } from "../../../../../../runtime/connections/planner/tests/shared-l2-pack.ts";
import {
  createFxkmKbQueryProvider,
  openLayeredModelDatabase,
  openModelDbReader,
  openModelDbWriter,
  writeKnowledgePackToModelDb
} from "../index.ts";
import { makeEnvPack, makeWorkspacePack } from "./fixtures.ts";

const tempDirs: string[] = [];

async function createTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "fluxiq-fxkm-model-db-"));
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

describe("connections Rust @fluxiq/fxkm model-db", () => {
  it("writes 3 immutable .fxkm layers and merges queries with strict precedence and zero SQLite", async () => {
    const dir = await createTempDir();
    const globalPath = join(dir, "global-model.fxkm");
    const envPath = join(dir, "env-synthetic.fxkm");
    const workspacePath = join(dir, "workspace-project.fxkm");

    const sharedRuleId = "rule.shared.checkout";
    const envPackBase = makeEnvPack(sharedRuleId);
    const wsPackBase = makeWorkspacePack(sharedRuleId);

    const envPack: KnowledgePack = {
      ...envPackBase,
      facts: [
        ...envPackBase.facts,
        {
          id: "fact.env.semkey",
          predicate: "used_for",
          args: [lit("checkout_panel"), lit("order_completion")],
          layer: "l2_environment",
          evidenceGrade: "validated",
          source: "env_source",
          license: "Apache-2.0"
        },
        {
          id: "fact.env.extra",
          predicate: "action_risk",
          args: [lit("commit_order"), lit("lasting"), lit("Irreversible purchase"), lit(true)],
          layer: "l2_environment",
          evidenceGrade: "observed_fact",
          source: "env_safety",
          license: "Apache-2.0"
        }
      ]
    };
    const workspacePack: KnowledgePack = {
      ...wsPackBase,
      facts: [
        ...wsPackBase.facts,
        {
          id: "fact.ws.semkey",
          predicate: "used_for",
          args: [lit("checkout_panel"), lit("order_completion")],
          layer: "l2_5_workspace",
          evidenceGrade: "promoted",
          truth: "false",
          source: "ws_source",
          license: "Apache-2.0"
        }
      ]
    };

    const [globalMeta, envMeta, workspaceMeta] = await Promise.all([
      writeKnowledgePackToModelDb({ filePath: globalPath, pack: FLUXIQ_GLOBAL_MODEL_V1 }),
      writeKnowledgePackToModelDb({ filePath: envPath, pack: envPack }),
      writeKnowledgePackToModelDb({ filePath: workspacePath, pack: workspacePack })
    ]);

    expect(globalMeta.factCount).toBe(FLUXIQ_GLOBAL_MODEL_V1.facts.length);
    expect(globalMeta.lexiconCount).toBe(FLUXIQ_GLOBAL_MODEL_V1.lexicon.length);
    expect(globalMeta.ruleCount).toBe(FLUXIQ_GLOBAL_MODEL_V1.rules.length);
    expect(globalMeta.fileSizeBytes).toBeGreaterThan(0);
    expect(envMeta.layer).toBe("l2_environment");
    expect(workspaceMeta.layer).toBe("l2_5_workspace");

    const layered = await openLayeredModelDatabase({
      globalPath,
      envPaths: [envPath],
      workspacePath
    });

    try {
      const stats = await layered.getStats();
      expect(stats.layers.length).toBe(3);
      expect(stats.layers[0]?.layer).toBe("l2_5_workspace");
      expect(stats.layers[1]?.layer).toBe("l2_environment");
      expect(stats.layers[2]?.layer).toBe("l1_global");
      expect(stats.combinedDigest.length).toBeGreaterThan(20);

      // Strict semantic-key precedence: L2.5 overrides L2 for the same (pred, arg0, arg1)
      const mergedSemKey = await layered.lookupFactsByPredicateAndArg0("used_for", "checkout_panel");
      expect(mergedSemKey.length).toBe(1);
      expect(mergedSemKey[0]?.layer).toBe("l2_5_workspace");
      expect(mergedSemKey[0]?.truth).toBe("false");

      // Multi-arg extras round-trip losslessly (action_risk 4-arg tuple with boolean requiresPermission)
      const riskFacts = await layered.lookupFactsByPredicateAndArg0("action_risk", "commit_order");
      expect(riskFacts.length).toBe(1);
      expect(riskFacts[0]?.args).toEqual([
        lit("commit_order"),
        lit("lasting"),
        lit("Irreversible purchase"),
        lit(true)
      ]);

      // Rule ID precedence: L2.5 overrides L2 for the same ruleId
      const overriddenRule = await layered.getItemById(sharedRuleId);
      expect(overriddenRule?.kind).toBe("transition_rule");
      if (overriddenRule?.kind === "transition_rule") {
        expect(overriddenRule.layer).toBe("l2_5_workspace");
        expect(overriddenRule.rule.name).toBe("Workspace Overridden Transition");
      }

      // Concept item detail merges related facts and lexicon IDs across layers
      const conceptRecord = await layered.getItemById("concept:checkout_panel");
      expect(conceptRecord?.kind).toBe("concept");
      if (conceptRecord?.kind === "concept") {
        expect(conceptRecord.relatedFactIds.length).toBeGreaterThanOrEqual(2);
        expect(conceptRecord.lexiconEntryIds.length).toBeGreaterThanOrEqual(2);
      }

      // Cold [S9] provenance frame lookup via typed ID
      const factDetail = await layered.getItemById("l1:f:0");
      expect(factDetail?.kind).toBe("fact");

      // Lexicon lookup across layers
      const lexHits = await layered.lookupLexiconByTokens(["order summary", "instant dispatch"]);
      expect(lexHits.some((entry) => entry.concept === "checkout_panel" && entry.layer === "l2_5_workspace")).toBe(true);
      expect(lexHits.some((entry) => entry.concept === "checkout_panel" && entry.layer === "l2_environment")).toBe(true);

      // Role-split rule trigger lookup
      const triggeredRules = await layered.lookupRulesByTriggers({
        actions: ["activate"],
        concepts: ["checkout_panel"]
      });
      const sharedMatch = triggeredRules.find((rule) => rule.id === sharedRuleId);
      expect(sharedMatch?.layer).toBe("l2_5_workspace");

      // Exact, prefix, and bounded trigram search with estimate/truncation metadata
      const exactSearch = await layered.searchItems({ text: "checkout_panel", limit: 20 });
      expect(exactSearch.items.some((hit) => hit.id === "concept:checkout_panel")).toBe(true);
      expect(exactSearch.totalCountEstimate).toBeGreaterThanOrEqual(1);
      expect(exactSearch.mode).toBe("exact");

      const prefixSearch = await layered.searchItems({ text: "checkout*", limit: 20 });
      expect(prefixSearch.items.some((hit) => hit.id === "concept:checkout_panel")).toBe(true);
      expect(prefixSearch.mode).toContain("prefix");

      const trigramSearch = await layered.searchItems({ text: "*eckout_pan*", limit: 20 });
      expect(trigramSearch.items.some((hit) => hit.id === "concept:checkout_panel")).toBe(true);
      expect(trigramSearch.mode).toContain("trigram");

      // Neighborhood subgraph (1-hop & 2-hop) and landmark snapshot validate cleanly
      const hop1 = await layered.getNeighborhoodSubgraph({
        focusId: "concept:checkout_panel",
        depth: 1,
        maxNodes: 25
      });
      expect(() => inspectorGraphSnapshotSchema.parse(hop1)).not.toThrow();
      expect(hop1.nodes.some((node) => node.id === "concept:checkout_panel")).toBe(true);

      const hop2 = await layered.getNeighborhoodSubgraph({
        focusId: "concept:checkout_panel",
        depth: 2,
        maxNodes: 40
      });
      expect(() => inspectorGraphSnapshotSchema.parse(hop2)).not.toThrow();
      expect(hop2.nodes.length).toBeLessThanOrEqual(40);

      const landmarks = await layered.getLandmarkSubgraph({ maxNodes: 30 });
      expect(() => inspectorGraphSnapshotSchema.parse(landmarks)).not.toThrow();
      expect(landmarks.nodes.length).toBeGreaterThan(0);
      expect(landmarks.nodes.length).toBeLessThanOrEqual(30);
    } finally {
      await layered.close();
    }
  });

  it("supports incremental L2.5 WAL upserts, tombstones, compaction, and reopen", async () => {
    const dir = await createTempDir();
    const workspacePath = join(dir, "incremental-workspace.fxkm");

    const writer = await openModelDbWriter(workspacePath, {
      packId: "workspace.incremental",
      layer: "l2_5_workspace"
    });

    const fact: KnowledgeFact = {
      id: "ws.fact.1",
      predicate: "is_a",
      args: [lit("espresso_cup"), lit("drinkware")],
      layer: "l2_5_workspace",
      evidenceGrade: "corroborated",
      source: "ws_test",
      license: "Apache-2.0"
    };
    const entry: ConceptLexiconEntry = {
      id: "ws.lex.1",
      concept: "espresso_cup",
      surfaceForms: ["espresso cups"],
      polarity: "positive",
      layer: "l2_5_workspace",
      evidenceGrade: "corroborated"
    };
    const rule: ConnectionRule = {
      kind: "fact",
      id: "ws.rule.1",
      stratum: 1,
      layer: "l2_5_workspace",
      evidenceGrade: "validated",
      provenance: {
        supportCount: 4,
        distinctContextCount: 2,
        logicalCounterexampleCount: 0,
        environmentFaultCount: 0,
        specificity: 1.5,
        recencyMs: 1735000001000,
        linguisticMatchStrength: 1,
        supportIds: ["s1"],
        logicalCounterexampleIds: []
      },
      when: [whenClause(atom("is_a", v("x"), lit("espresso_cup")))],
      assert: atom("is_a", v("x"), lit("product"))
    };

    try {
      await writer.upsertFact(fact);
      await writer.upsertLexicon(entry);
      await writer.upsertRule(rule);

      // Reader opened after WAL writes sees live L2.5 entries immediately
      const liveReader = await openModelDbReader(workspacePath, { readonly: false });
      try {
        const walSearch = await liveReader.searchItems({ text: "resso_cup", limit: 20 });
        expect(walSearch.items.some((hit) => hit.id === "concept:espresso_cup")).toBe(true);
        const foundFacts = await liveReader.lookupFactsByPredicateAndArg0("is_a", "espresso_cup");
        expect(foundFacts.length).toBe(1);
        expect(foundFacts[0]?.args).toEqual(fact.args);
        const foundLex = await liveReader.lookupLexiconByTokens(["espresso cup"]);
        expect(foundLex.some((item) => item.concept === "espresso_cup")).toBe(true);
        const foundRules = await liveReader.lookupRulesByTriggers({ concepts: ["espresso_cup"] });
        expect(foundRules.some((item) => item.id === "ws.rule.1")).toBe(true);
      } finally {
        await liveReader.close();
      }

      // Tombstone deletes the fact; compaction persists remaining entries into a digest-named .fxkm
      expect(await writer.deleteFact(fact.id)).toBe(true);
      const compactedPath = await writer.compact();
      expect(existsSync(compactedPath)).toBe(true);
    } finally {
      await writer.close();
    }

    const reopened = await openModelDbReader(workspacePath, { readonly: true });
    try {
      expect(await reopened.lookupFactsByPredicateAndArg0("is_a", "espresso_cup")).toEqual([]);
      expect((await reopened.lookupLexiconByTokens(["espresso"])).some((item) => item.concept === "espresso_cup")).toBe(true);
      expect((await reopened.lookupRulesByTriggers({ concepts: ["espresso_cup"] })).some((item) => item.id === "ws.rule.1")).toBe(true);
    } finally {
      await reopened.close();
    }
  });

  it("achieves sub-millisecond indexed lookup and O(1) taxonomy oracle over 10,000 facts", async () => {
    const dir = await createTempDir();
    const benchPath = join(dir, "benchmark-10k.fxkm");

    const factCount = 10_000;
    const facts: KnowledgeFact[] = [];
    for (let index = 0; index < factCount; index += 1) {
      facts.push({
        id: `bench.fact.${String(index)}`,
        predicate: index % 2 === 0 ? "is_a" : "part_of",
        args: [lit(`entity_${String(index)}`), lit(`group_${String(index % 250)}`)],
        layer: "l1_global",
        evidenceGrade: "observed_fact"
      });
    }

    const basePack: Omit<KnowledgePack, "digest"> = {
      schemaVersion: "1.0.0",
      id: "bench.10k.pack",
      version: "1.0.0",
      name: "10k Fact Benchmark Pack",
      layer: "l1_global",
      facts,
      lexicon: [],
      rules: []
    };
    const pack: KnowledgePack = {
      ...basePack,
      digest: computeKnowledgePackDigest(basePack)
    };

    const meta = await writeKnowledgePackToModelDb({
      filePath: benchPath,
      pack,
      bulkMode: true
    });
    expect(meta.factCount).toBe(factCount);

    const reader = await openModelDbReader(benchPath, { readonly: true });
    try {
      const nativeStore = reader.getNativeStore();
      expect(nativeStore.isSubtypeOf("entity_0", "group_0")).toBe(true);
      expect(nativeStore.isSubtypeOf("group_0", "entity_0")).toBe(false);

      const iterations = 50;
      const durationsMs: number[] = [];
      for (let sample = 0; sample < iterations; sample += 1) {
        const targetIndex = (sample * 197) % factCount;
        const pred = targetIndex % 2 === 0 ? "is_a" : "part_of";
        const arg0 = `entity_${String(targetIndex)}`;

        const start = performance.now();
        const found = await reader.lookupFactsByPredicateAndArg0(pred, arg0);
        durationsMs.push(performance.now() - start);

        expect(found.length).toBe(1);
        expect(found[0]?.args[1]).toEqual(lit(`group_${String(targetIndex % 250)}`));
      }

      const sorted = [...durationsMs].sort((left, right) => left - right);
      const medianMs = sorted[Math.floor(sorted.length / 2)] ?? Number.POSITIVE_INFINITY;
      expect(medianMs).toBeLessThan(1);

      const conceptStart = performance.now();
      const groupFacts = await reader.lookupFactsForConcept("group_42", 50);
      const conceptElapsed = performance.now() - conceptStart;
      expect(groupFacts.length).toBe(40);
      expect(conceptElapsed).toBeLessThan(2);
    } finally {
      await reader.close();
    }
  });

  it("solves all 5 synthetic benchmarks live through createFxkmKbQueryProvider over .fxkm", async () => {
    const dir = await createTempDir();
    const globalPath = join(dir, "global-v1.fxkm");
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

    await Promise.all([
      writeKnowledgePackToModelDb({ filePath: globalPath, pack: FLUXIQ_GLOBAL_MODEL_V1 }),
      writeKnowledgePackToModelDb({ filePath: envPath, pack: sharedL2 })
    ]);

    const layered = await openLayeredModelDatabase({
      globalPath,
      envPaths: [envPath]
    });
    const provider = createFxkmKbQueryProvider(layered);

    try {
      expect(await provider.checkIsA("mug", "drinkware")).toBe(true);
      expect(await provider.checkIsA("drinkware", "mug")).toBe(false);

      const risks = await provider.lookupExactActionRisk(["commit_order"]);
      expect(risks.get("commit_order")?.concept).toBe("purchase");
      expect(risks.get("commit_order")?.risk).toBe("lasting");
      expect(risks.get("commit_order")?.requiresPermission).toBe(true);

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

      for (const item of scenarios) {
        const world = new SyntheticWorld(item.scenario.environment, item.scenario.worldSpec);
        const result = await runSymbolicSliceLoop({
          environment: item.scenario.environment,
          world,
          provider,
          goal: item.goal,
          budget: { maxAdvisoryFacts: 0, maxActivationHops: 0 },
          allowLasting: item.allowLasting
        });

        expect(result.status, `scenario ${item.scenario.id} should achieve goal via FXKM`).toBe("achieved");
        expect(world.currentScreen()).toBe(item.scenario.expectedFinalScreen);
      }
    } finally {
      await provider.close();
      await layered.close();
    }
  });
});
