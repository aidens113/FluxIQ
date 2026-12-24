import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import sqlite3 from "sqlite3";
import {
  conceptLexiconEntrySchema,
  connectionRuleSchema,
  knowledgeFactSchema,
  type ConceptLexiconEntry,
  type ConnectionRule,
  type KnowledgeFact
} from "@fluxiq/contracts/connections";
import {
  createSymbolInterner,
  encodeEvidenceGradeCode,
  encodeFactBinary,
  encodeKnowledgeLayerCode,
  encodeLexiconBinary,
  encodePolarityCode,
  encodeRuleBinary,
  encodeRuleKindCode,
  type BinarySymbolInterner
} from "../../../../../runtime/connections/binary-codec/index.ts";
import {
  extractFactIndexKeys,
  extractLexiconTokenKeys,
  extractRuleTriggers
} from "./indexing.ts";
import {
  MODEL_DB_FORMAT_VERSION,
  MODEL_DB_INDEX_STATEMENTS,
  MODEL_DB_TABLE_STATEMENTS,
  openSqliteHandle,
  toSqliteBlob,
  type SqliteHandle
} from "./schema.ts";
import type { ModelDbWriter, OpenModelDbWriterOptions } from "./types.ts";
import { encodeSpecificityInt } from "./writer.ts";

async function flushNewSymbols(
  handle: SqliteHandle,
  interner: BinarySymbolInterner,
  persistedCount: number
): Promise<number> {
  const symbols = interner.symbols();
  for (let id = persistedCount; id < symbols.length; id += 1) {
    const text = symbols[id];
    if (text !== undefined) {
      await handle.run(`INSERT OR IGNORE INTO symbols (id, text) VALUES (?, ?)`, [id, text]);
    }
  }
  return symbols.length;
}

async function refreshCountMeta(handle: SqliteHandle, symbolCount: number): Promise<void> {
  const [factRow, lexRow, ruleRow] = await Promise.all([
    handle.get<{ count: number }>("SELECT COUNT(*) AS count FROM facts"),
    handle.get<{ count: number }>("SELECT COUNT(*) AS count FROM lexicon"),
    handle.get<{ count: number }>("SELECT COUNT(*) AS count FROM rules")
  ]);
  const updates: readonly (readonly [string, string])[] = [
    ["factCount", String(factRow?.count ?? 0)],
    ["lexiconCount", String(lexRow?.count ?? 0)],
    ["ruleCount", String(ruleRow?.count ?? 0)],
    ["symbolCount", String(symbolCount)]
  ];
  for (const [key, value] of updates) {
    await handle.run(`INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)`, [key, value]);
  }
}

/**
 * Opens a writable WAL-mode Model Database supporting incremental `upsertFact`, `upsertLexicon`,
 * and `upsertRule` updates for workspace (L2.5) persistence.
 */
export async function openModelDbWriter(
  filePath: string,
  options?: OpenModelDbWriterOptions
): Promise<ModelDbWriter> {
  if (filePath !== ":memory:") {
    await mkdir(dirname(filePath), { recursive: true });
  }

  const handle = await openSqliteHandle(
    filePath,
    sqlite3.OPEN_READWRITE | sqlite3.OPEN_CREATE
  );

  try {
    await handle.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;");
    await handle.exec(
      `${[...MODEL_DB_TABLE_STATEMENTS, ...MODEL_DB_INDEX_STATEMENTS].join(";\n")};`
    );

    const existingSymbols = await handle.all<{ id: number; text: string }>(
      "SELECT id, text FROM symbols ORDER BY id ASC"
    );
    const ordered: string[] = [];
    for (const row of existingSymbols) {
      ordered[row.id] = row.text;
    }
    const interner = createSymbolInterner(ordered);
    let persistedSymbolCount = interner.size;

    const initialMeta: readonly (readonly [string, string])[] = [
      ["formatVersion", String(MODEL_DB_FORMAT_VERSION)],
      ["packId", options?.packId ?? "workspace.default"],
      ["version", options?.version ?? "0.1.0"],
      ["name", options?.name ?? "Workspace Model Database"],
      ["layer", options?.layer ?? "l2_5_workspace"],
      ["digest", "0".repeat(64)],
      ...(options?.environmentId !== undefined
        ? ([["environmentId", options.environmentId]] as const)
        : []),
      ...(options?.description !== undefined
        ? ([["description", options.description]] as const)
        : []),
      ...(options?.license !== undefined ? ([["license", options.license]] as const) : [])
    ];
    for (const [key, value] of initialMeta) {
      await handle.run(`INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)`, [key, value]);
    }

    async function runInTransaction(work: () => Promise<void>): Promise<void> {
      await handle.run("BEGIN IMMEDIATE");
      try {
        await work();
        await handle.run("COMMIT");
      } catch (error) {
        await handle.run("ROLLBACK").catch(() => {
          /* best-effort: rollback failed incremental write transaction before rethrowing */
        });
        throw error;
      }
    }

    return {
      async upsertFact(fact: KnowledgeFact): Promise<void> {
        const validated = knowledgeFactSchema.parse(fact);
        await runInTransaction(async () => {
          const keys = extractFactIndexKeys(validated);
          const predId = interner.intern(keys.predicate);
          const arg0Id = keys.arg0 !== undefined ? interner.intern(keys.arg0) : null;
          const arg1Id = keys.arg1 !== undefined ? interner.intern(keys.arg1) : null;
          const payload = toSqliteBlob(encodeFactBinary(validated, interner));
          persistedSymbolCount = await flushNewSymbols(handle, interner, persistedSymbolCount);
          await handle.run(
            `INSERT OR REPLACE INTO facts (id, pred_id, arg0_id, arg1_id, layer, payload)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [
              validated.id,
              predId,
              arg0Id,
              arg1Id,
              encodeKnowledgeLayerCode(validated.layer),
              payload
            ]
          );
          await refreshCountMeta(handle, persistedSymbolCount);
        });
      },

      async upsertLexicon(entry: ConceptLexiconEntry): Promise<void> {
        const validated = conceptLexiconEntrySchema.parse(entry);
        await runInTransaction(async () => {
          const conceptId = interner.intern(validated.concept);
          const payload = toSqliteBlob(encodeLexiconBinary(validated, interner));
          const tokenKeys = extractLexiconTokenKeys(validated).map((item) => ({
            tokenId: interner.intern(item.token),
            isPhrase: item.isPhrase
          }));
          persistedSymbolCount = await flushNewSymbols(handle, interner, persistedSymbolCount);
          await handle.run(
            `INSERT OR REPLACE INTO lexicon (id, concept_id, polarity, layer, payload)
             VALUES (?, ?, ?, ?, ?)`,
            [
              validated.id,
              conceptId,
              encodePolarityCode(validated.polarity),
              encodeKnowledgeLayerCode(validated.layer),
              payload
            ]
          );
          await handle.run("DELETE FROM lexicon_tokens WHERE entry_id = ?", [validated.id]);
          for (const item of tokenKeys) {
            await handle.run(
              `INSERT INTO lexicon_tokens (token_id, entry_id, is_phrase) VALUES (?, ?, ?)`,
              [item.tokenId, validated.id, item.isPhrase]
            );
          }
          await refreshCountMeta(handle, persistedSymbolCount);
        });
      },

      async upsertRule(rule: ConnectionRule): Promise<void> {
        const validated = connectionRuleSchema.parse(rule);
        await runInTransaction(async () => {
          const stratum = validated.kind === "fact" ? validated.stratum : 0;
          const payload = toSqliteBlob(encodeRuleBinary(validated, interner));
          const triggers = extractRuleTriggers(validated).map((item) => ({
            triggerKind: item.triggerKind,
            symId: interner.intern(item.symbol)
          }));
          persistedSymbolCount = await flushNewSymbols(handle, interner, persistedSymbolCount);
          await handle.run(
            `INSERT OR REPLACE INTO rules (
              id, kind, stratum, layer, grade, support_count, counterexample_count, specificity, payload
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              validated.id,
              encodeRuleKindCode(validated.kind),
              stratum,
              encodeKnowledgeLayerCode(validated.layer),
              encodeEvidenceGradeCode(validated.evidenceGrade),
              validated.provenance.supportCount,
              validated.provenance.logicalCounterexampleCount,
              encodeSpecificityInt(validated.provenance.specificity),
              payload
            ]
          );
          await handle.run("DELETE FROM rule_triggers WHERE rule_id = ?", [validated.id]);
          for (const trigger of triggers) {
            await handle.run(
              `INSERT INTO rule_triggers (trigger_kind, trigger_sym_id, rule_id)
               VALUES (?, ?, ?)`,
              [trigger.triggerKind, trigger.symId, validated.id]
            );
          }
          await refreshCountMeta(handle, persistedSymbolCount);
        });
      },

      async deleteFact(id: string): Promise<boolean> {
        let deleted = false;
        await runInTransaction(async () => {
          const result = await handle.run("DELETE FROM facts WHERE id = ?", [id]);
          deleted = result.changes > 0;
          if (deleted) await refreshCountMeta(handle, persistedSymbolCount);
        });
        return deleted;
      },

      async deleteLexicon(id: string): Promise<boolean> {
        let deleted = false;
        await runInTransaction(async () => {
          await handle.run("DELETE FROM lexicon_tokens WHERE entry_id = ?", [id]);
          const result = await handle.run("DELETE FROM lexicon WHERE id = ?", [id]);
          deleted = result.changes > 0;
          if (deleted) await refreshCountMeta(handle, persistedSymbolCount);
        });
        return deleted;
      },

      async deleteRule(id: string): Promise<boolean> {
        let deleted = false;
        await runInTransaction(async () => {
          await handle.run("DELETE FROM rule_triggers WHERE rule_id = ?", [id]);
          const result = await handle.run("DELETE FROM rules WHERE id = ?", [id]);
          deleted = result.changes > 0;
          if (deleted) await refreshCountMeta(handle, persistedSymbolCount);
        });
        return deleted;
      },

      async setMeta(entries: Readonly<Record<string, string>>): Promise<void> {
        await runInTransaction(async () => {
          for (const [key, value] of Object.entries(entries)) {
            await handle.run(`INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)`, [key, value]);
          }
        });
      },

      async close(): Promise<void> {
        await handle.close();
      }
    };
  } catch (error) {
    await handle.close().catch(() => {
      /* best-effort: close handle after initialization failure */
    });
    throw error;
  }
}
