// @fluxiq-test-group real-sql
import sqlite3 from "sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import {
  computeKnowledgePackDigest,
  knowledgePackSchema,
  type ConceptLexiconEntry,
  type KnowledgeFact,
  type TransitionRule
} from "@fluxiq/contracts/connections";
import { SHARED_BENCHMARK_ENVIRONMENT } from "../../../../../runtime/connections/benchmarks/index.ts";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../../../../runtime/connections/global-model/index.ts";
import {
  compileKnowledgeBase,
  verifyKnowledgeBase
} from "../../../../../runtime/connections/knowledge-base/index.ts";
import type { CounterexampleRecord } from "../../../../../runtime/connections/learning/index.ts";
import { createConnectionsWorkspaceStore } from "../index.ts";

const openDatabases: sqlite3.Database[] = [];

function openMemoryDatabase(): sqlite3.Database {
  const db = new sqlite3.Database(":memory:");
  openDatabases.push(db);
  return db;
}

function closeDatabase(db: sqlite3.Database): Promise<void> {
  return new Promise((resolve, reject) => {
    db.close((error) => {
      if (error) {
        reject(error);
        return;
      }
      resolve();
    });
  });
}

afterEach(async () => {
  while (openDatabases.length > 0) {
    const db = openDatabases.pop();
    if (db !== undefined) {
      await closeDatabase(db);
    }
  }
});

function makeTransitionRule(
  id: string,
  overrides: Partial<TransitionRule> = {}
): TransitionRule {
  return {
    kind: "transition",
    id,
    layer: "l2_5_workspace",
    evidenceGrade: "promoted",
    provenance: {
      supportCount: 3,
      distinctContextCount: 2,
      logicalCounterexampleCount: 0,
      environmentFaultCount: 0,
      specificity: 2,
      recencyMs: 10_000,
      linguisticMatchStrength: 0.9,
      supportIds: ["s1", "s2", "s3"],
      logicalCounterexampleIds: [],
      source: "learning.anti_unify",
      updatedAtMs: 10_000
    },
    when: [
      {
        atom: {
          predicate: "offers_action",
          args: [
            { kind: "variable", name: "$target", valueType: "nodeId" },
            { kind: "literal", value: "activate" }
          ]
        },
        expectedTruth: "true"
      },
      {
        atom: {
          predicate: "node_attr",
          args: [
            { kind: "variable", name: "$target", valueType: "nodeId" },
            { kind: "literal", value: "role" },
            { kind: "literal", value: "dossier" }
          ]
        },
        expectedTruth: "true"
      }
    ],
    do: {
      action: "activate",
      target: { kind: "variable", name: "$target", valueType: "nodeId" }
    },
    expect: [
      {
        kind: "context_changed",
        field: "screen",
        expectedValue: { kind: "literal", value: "dossier_detail" }
      }
    ],
    safety: "reversible",
    ...overrides
  };
}

describe("createConnectionsWorkspaceStore (L2.5 SQLite persistence)", () => {
  it("persists rules, facts, lexicon entries, and counterexamples scoped by (projectId, environmentId)", async () => {
    const db = openMemoryDatabase();
    const store = createConnectionsWorkspaceStore(db);

    const scopeA = { projectId: "proj-alpha", environmentId: SHARED_BENCHMARK_ENVIRONMENT.id };
    const scopeB = { projectId: "proj-beta", environmentId: SHARED_BENCHMARK_ENVIRONMENT.id };

    const ruleInitial = makeTransitionRule("l25.open_dossier", { evidenceGrade: "hypothesis" });
    await store.upsertRule({ ...scopeA, rule: ruleInitial, nowMs: 1_000 });

    // Upsert updates existing rule in-place.
    const rulePromoted = makeTransitionRule("l25.open_dossier", {
      evidenceGrade: "promoted",
      provenance: {
        ...ruleInitial.provenance,
        supportCount: 4,
        supportIds: ["s1", "s2", "s3", "s4"],
        updatedAtMs: 2_000
      }
    });
    await store.upsertRule({ ...scopeA, rule: rulePromoted, nowMs: 2_000 });

    // Refuted rule stored in same scope; excluded from pack export by default.
    const ruleRefuted = makeTransitionRule("l25.obsolete_rule", { evidenceGrade: "refuted" });
    await store.upsertRule({ ...scopeA, rule: ruleRefuted, nowMs: 2_500 });

    // Isolated rule in a different project.
    const ruleOtherProject = makeTransitionRule("l25.other_project_rule");
    await store.upsertRule({ ...scopeB, rule: ruleOtherProject, nowMs: 3_000 });

    const fact: KnowledgeFact = {
      id: "fact.l25.dossier_is_record",
      predicate: "is_a",
      args: [
        { kind: "literal", value: "dossier" },
        { kind: "literal", value: "record" }
      ],
      layer: "l2_5_workspace",
      evidenceGrade: "validated",
      source: "workspace.learning"
    };
    await store.upsertFact({ ...scopeA, fact, nowMs: 2_100 });

    const lexEntry: ConceptLexiconEntry = {
      id: "lex.l25.open_dossier",
      concept: "open_record",
      surfaceForms: ["open dossier", "inspect ledger"],
      polarity: "positive",
      partOfSpeech: "phrase",
      layer: "l2_5_workspace",
      evidenceGrade: "corroborated",
      matchWeight: 0.9
    };
    await store.upsertLexiconEntry({ ...scopeA, entry: lexEntry, nowMs: 2_200 });

    const cex: CounterexampleRecord = {
      counterexampleId: "cex:l25.open_dossier:s_auth_1",
      ruleId: "l25.open_dossier",
      sampleId: "s_auth_1",
      contextKey: "portal_unauthenticated",
      classification: "logical_counterexample",
      action: "activate",
      targetNodeId: "n_restricted",
      reason: "Auth verification detour intercepted dossier open.",
      beforeObservations: [],
      afterObservations: [],
      stateDiff: {
        nodesAdded: ["n_passcode"],
        nodesRemoved: [],
        attrsChanged: [],
        contextChanged: [
          { field: "screen", previousValue: "portal_lobby", nextValue: "auth_verification" }
        ]
      },
      recordedAtMs: 2_300
    };
    await store.recordCounterexample({ ...scopeA, counterexample: cex });

    // Reload via a fresh store wrapper against the same SQLite database.
    const reloadedStore = createConnectionsWorkspaceStore(db);

    const listedRulesA = await reloadedStore.listRules(scopeA);
    expect(listedRulesA.map((r) => r.id)).toEqual(["l25.obsolete_rule", "l25.open_dossier"]);
    expect(await reloadedStore.getRule({ ...scopeA, ruleId: "l25.open_dossier" })).toEqual(
      rulePromoted
    );

    const listedRulesB = await reloadedStore.listRules(scopeB);
    expect(listedRulesB.map((r) => r.id)).toEqual(["l25.other_project_rule"]);

    expect(await reloadedStore.listFacts(scopeA)).toEqual([fact]);
    expect(await reloadedStore.listLexiconEntries(scopeA)).toEqual([lexEntry]);
    expect(
      await reloadedStore.listCounterexamples({
        ...scopeA,
        ruleId: "l25.open_dossier",
        classification: "logical_counterexample"
      })
    ).toEqual([cex]);

    // Export L2.5 workspace KnowledgePack and verify schema, SHA-256 digest, Static Verifier, and KB compilation.
    const exportedPack = await reloadedStore.exportWorkspacePack({
      ...scopeA,
      dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id],
      createdAtMs: 5_000
    });

    expect(knowledgePackSchema.parse(exportedPack)).toEqual(exportedPack);
    expect(exportedPack.layer).toBe("l2_5_workspace");
    expect(exportedPack.environmentId).toBe(SHARED_BENCHMARK_ENVIRONMENT.id);
    expect(exportedPack.digest).toBe(computeKnowledgePackDigest(exportedPack));
    expect(exportedPack.rules.map((r) => r.id)).toEqual(["l25.open_dossier"]);
    expect(exportedPack.facts).toEqual([fact]);
    expect(exportedPack.lexicon).toEqual([lexEntry]);

    const verification = verifyKnowledgeBase(
      [FLUXIQ_GLOBAL_MODEL_V0, exportedPack],
      SHARED_BENCHMARK_ENVIRONMENT
    );
    expect(verification.ok).toBe(true);

    const compiled = compileKnowledgeBase(
      [FLUXIQ_GLOBAL_MODEL_V0, exportedPack],
      SHARED_BENCHMARK_ENVIRONMENT
    );
    expect(compiled.rulesById.get("l25.open_dossier")?.evidenceGrade).toBe("promoted");
    expect(compiled.isSubtypeOf("dossier", "record")).toBe(true);
  });

  it("supports deleting persisted rules cleanly", async () => {
    const db = openMemoryDatabase();
    const store = createConnectionsWorkspaceStore(db);
    const scope = { projectId: "proj-del", environmentId: SHARED_BENCHMARK_ENVIRONMENT.id };

    await store.upsertRule({ ...scope, rule: makeTransitionRule("l25.temp_rule") });
    expect(await store.deleteRule({ ...scope, ruleId: "l25.temp_rule" })).toBe(true);
    expect(await store.deleteRule({ ...scope, ruleId: "l25.temp_rule" })).toBe(false);
    expect(await store.getRule({ ...scope, ruleId: "l25.temp_rule" })).toBeUndefined();
  });
});
