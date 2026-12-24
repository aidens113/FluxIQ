// @fluxiq-test-group real-sql
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import sqlite3 from "sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import {
  computeKnowledgePackDigest,
  inspectorGraphSnapshotSchema,
  type ConceptLexiconEntry,
  type ConnectionRule,
  type KnowledgeFact,
  type KnowledgePack
} from "@fluxiq/contracts/connections";
import { FLUXIQ_GLOBAL_MODEL_V1 } from "../../../../../../runtime/connections/global-model/index.ts";
import {
  openLayeredModelDatabase,
  openModelDbReader,
  openModelDbWriter,
  openSqliteHandle,
  writeKnowledgePackToModelDb
} from "../index.ts";
import { makeEnvPack, makeWorkspacePack } from "./fixtures.ts";

const tempDirs: string[] = [];

async function createTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "fluxiq-model-db-"));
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

function containsRawJsonDelimiters(bytes: Uint8Array | Buffer): boolean {
  const text = new TextDecoder("latin1").decode(bytes);
  return (
    text.includes('{"') ||
    text.includes('":') ||
    text.includes('"}') ||
    text.includes('["') ||
    text.includes('"]')
  );
}

describe("connections binary-indexed SQLite model-db", () => {
  it("writes 3 separate layer DBs with zero JSON payloads and merges queries in strict precedence order", async () => {
    const dir = await createTempDir();
    const globalPath = join(dir, "global-model.sqlite");
    const envPath = join(dir, "env-synthetic.sqlite");
    const workspacePath = join(dir, "workspace-project.sqlite");

    const sharedRuleId = "rule.shared.checkout";
    const envPack = makeEnvPack(sharedRuleId);
    const workspacePack = makeWorkspacePack(sharedRuleId);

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

    // Verify ZERO JSON text in raw SQLite BLOB payload columns
    const rawGlobal = await openSqliteHandle(globalPath, sqlite3.OPEN_READONLY);
    try {
      const factBlobs = await rawGlobal.all<{ payload: Buffer }>("SELECT payload FROM facts");
      const lexBlobs = await rawGlobal.all<{ payload: Buffer }>("SELECT payload FROM lexicon");
      const ruleBlobs = await rawGlobal.all<{ payload: Buffer }>("SELECT payload FROM rules");
      expect(factBlobs.length).toBe(FLUXIQ_GLOBAL_MODEL_V1.facts.length);
      expect(lexBlobs.length).toBe(FLUXIQ_GLOBAL_MODEL_V1.lexicon.length);
      expect(ruleBlobs.length).toBe(FLUXIQ_GLOBAL_MODEL_V1.rules.length);

      for (const row of [...factBlobs, ...lexBlobs, ...ruleBlobs]) {
        expect(containsRawJsonDelimiters(row.payload)).toBe(false);
      }
    } finally {
      await rawGlobal.close();
    }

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
      expect(stats.totalFacts).toBe(
        FLUXIQ_GLOBAL_MODEL_V1.facts.length + envPack.facts.length + workspacePack.facts.length
      );
      expect(stats.totalRules).toBe(
        FLUXIQ_GLOBAL_MODEL_V1.rules.length + envPack.rules.length + workspacePack.rules.length
      );

      // Strict layer precedence: L2.5 overrides L2 for the same fact ID and rule ID
      const overriddenFact = await layered.getItemById("fact.shared.override");
      expect(overriddenFact?.kind).toBe("fact");
      if (overriddenFact?.kind === "fact") {
        expect(overriddenFact.layer).toBe("l2_5_workspace");
        expect(overriddenFact.fact.args[1]).toEqual({
          kind: "literal",
          value: "priority_container"
        });
      }

      const overriddenRule = await layered.getItemById(sharedRuleId);
      expect(overriddenRule?.kind).toBe("transition_rule");
      if (overriddenRule?.kind === "transition_rule") {
        expect(overriddenRule.layer).toBe("l2_5_workspace");
        expect(overriddenRule.rule.name).toBe("Workspace Overridden Transition");
      }

      // Concept record merges facts and lexicon across L2 and L2.5
      const conceptRecord = await layered.getItemById("concept:checkout_panel");
      expect(conceptRecord?.kind).toBe("concept");
      if (conceptRecord?.kind === "concept") {
        expect(conceptRecord.layer).toBe("l2_5_workspace");
        expect(conceptRecord.relatedFactIds).toContain("fact.shared.override");
        expect(conceptRecord.relatedFactIds).toContain("fact.env.relation");
        expect(conceptRecord.lexiconEntryIds).toContain("lex.env.checkout");
        expect(conceptRecord.lexiconEntryIds).toContain("lex.ws.express");
      }

      // Indexed lexicon lookup (phrase + word across layers)
      const lexHits = await layered.lookupLexiconByTokens(["order summary", "instant dispatch"]);
      expect(lexHits.map((entry) => entry.id)).toEqual(["lex.ws.express", "lex.env.checkout"]);

      // Indexed rule trigger lookup (action / concept)
      const triggeredRules = await layered.lookupRulesByTriggers({
        actions: ["activate"],
        concepts: ["checkout_panel"]
      });
      const sharedTriggerMatch = triggeredRules.find((rule) => rule.id === sharedRuleId);
      expect(sharedTriggerMatch?.layer).toBe("l2_5_workspace");

      // Indexed fact lookup for concept across arg0 and arg1
      const conceptFacts = await layered.lookupFactsForConcept("checkout_panel");
      expect(conceptFacts.map((fact) => fact.id)).toContain("fact.shared.override");
      expect(conceptFacts.map((fact) => fact.id)).toContain("fact.env.relation");

      // Search across layers
      const search = await layered.searchItems({
        text: "checkout_panel",
        limit: 20
      });
      expect(search.items.length).toBeGreaterThan(0);
      expect(search.items.some((hit) => hit.id === "concept:checkout_panel")).toBe(true);

      // Neighborhood subgraph (depth 1 and depth 2) conforms to InspectorGraphSnapshot schema
      const hop1 = await layered.getNeighborhoodSubgraph({
        focusId: "concept:checkout_panel",
        depth: 1,
        maxNodes: 25
      });
      expect(() => inspectorGraphSnapshotSchema.parse(hop1)).not.toThrow();
      expect(hop1.nodes.length).toBeLessThanOrEqual(25);
      expect(hop1.nodes.some((node) => node.id === "concept:checkout_panel")).toBe(true);
      expect(hop1.edges.find((edge) => edge.kind === "is_a" && edge.targetId === "concept:priority_container")?.confidence).toBe(0.7);
      expect(hop1.edges.every((edge) => edge.confidence !== undefined)).toBe(true);

      const hop2 = await layered.getNeighborhoodSubgraph({
        focusId: "concept:checkout_panel",
        depth: 2,
        maxNodes: 40
      });
      expect(() => inspectorGraphSnapshotSchema.parse(hop2)).not.toThrow();
      expect(hop2.nodes.length).toBeLessThanOrEqual(40);

      // Landmark subgraph conforms to InspectorGraphSnapshot schema and respects maxNodes
      const landmarks = await layered.getLandmarkSubgraph({ maxNodes: 30 });
      expect(() => inspectorGraphSnapshotSchema.parse(landmarks)).not.toThrow();
      expect(landmarks.nodes.length).toBeGreaterThan(0);
      expect(landmarks.nodes.length).toBeLessThanOrEqual(30);
    } finally {
      await layered.close();
    }
  });

  it("supports incremental WAL upserts and deletes on a writable workspace DB", async () => {
    const dir = await createTempDir();
    const workspacePath = join(dir, "incremental-workspace.sqlite");

    const writer = await openModelDbWriter(workspacePath, {
      packId: "workspace.incremental",
      layer: "l2_5_workspace"
    });
    const reader = await openModelDbReader(workspacePath, { readonly: false });

    try {
      const fact: KnowledgeFact = {
        id: "ws.fact.1",
        predicate: "is_a",
        args: [
          { kind: "literal", value: "espresso_cup" },
          { kind: "literal", value: "drinkware" }
        ],
        layer: "l2_5_workspace",
        evidenceGrade: "corroborated"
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
        when: [
          {
            atom: {
              predicate: "is_a",
              args: [
                { kind: "variable", name: "x" },
                { kind: "literal", value: "espresso_cup" }
              ]
            }
          }
        ],
        assert: {
          predicate: "is_a",
          args: [
            { kind: "variable", name: "x" },
            { kind: "literal", value: "product" }
          ]
        }
      };

      await writer.upsertFact(fact);
      await writer.upsertLexicon(entry);
      await writer.upsertRule(rule);

      expect(await reader.lookupFactsByPredicateAndArg0("is_a", "espresso_cup")).toEqual([fact]);
      expect(await reader.lookupLexiconByTokens(["espresso cup"])).toEqual([entry]);
      expect(await reader.lookupRulesByTriggers({ concepts: ["espresso_cup"] })).toEqual([rule]);

      expect(await writer.deleteFact(fact.id)).toBe(true);
      expect(await reader.lookupFactsByPredicateAndArg0("is_a", "espresso_cup")).toEqual([]);
    } finally {
      await reader.close();
      await writer.close();
    }
  });

  it("achieves < 5 ms indexed lookup latency over a 10,000-fact SQLite Model Database", async () => {
    const dir = await createTempDir();
    const benchPath = join(dir, "benchmark-10k.sqlite");

    const factCount = 10_000;
    const facts: KnowledgeFact[] = [];
    for (let index = 0; index < factCount; index += 1) {
      facts.push({
        id: `bench.fact.${String(index)}`,
        predicate: index % 2 === 0 ? "is_a" : "part_of",
        args: [
          { kind: "literal", value: `entity_${String(index)}` },
          { kind: "literal", value: `group_${String(index % 250)}` }
        ],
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
      const warm = await reader.lookupFactsByPredicateAndArg0("is_a", "entity_0");
      expect(warm.length).toBe(1);

      const iterations = 25;
      const durationsMs: number[] = [];

      for (let sample = 0; sample < iterations; sample += 1) {
        const targetIndex = (sample * 397) % factCount;
        const pred = targetIndex % 2 === 0 ? "is_a" : "part_of";
        const arg0 = `entity_${String(targetIndex)}`;

        const start = performance.now();
        const found = await reader.lookupFactsByPredicateAndArg0(pred, arg0);
        const elapsed = performance.now() - start;

        expect(found.length).toBe(1);
        expect(found[0]?.id).toBe(`bench.fact.${String(targetIndex)}`);
        durationsMs.push(elapsed);
      }

      const sorted = [...durationsMs].sort((left, right) => left - right);
      const medianMs = sorted[Math.floor(sorted.length / 2)] ?? Number.POSITIVE_INFINITY;
      expect(medianMs).toBeLessThan(5);

      const conceptStart = performance.now();
      const groupFacts = await reader.lookupFactsForConcept("group_42", 50);
      const conceptElapsed = performance.now() - conceptStart;
      expect(groupFacts.length).toBe(40);
      expect(conceptElapsed).toBeLessThan(5);
    } finally {
      await reader.close();
    }
  });
});
