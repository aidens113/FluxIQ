import { mkdir, rm, stat } from "node:fs/promises";
import { dirname } from "node:path";
import sqlite3 from "sqlite3";
import {
  computeKnowledgePackDigest,
  knowledgePackSchema
} from "@fluxiq/contracts/connections";
import {
  createSymbolInterner,
  encodeEvidenceGradeCode,
  encodeFactBinary,
  encodeKnowledgeLayerCode,
  encodeLexiconBinary,
  encodePolarityCode,
  encodeRuleBinary,
  encodeRuleKindCode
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
  toSqliteBlob
} from "./schema.ts";
import type { ModelDbMeta, WriteKnowledgePackToModelDbInput } from "./types.ts";

const SPECIFICITY_SCALE = 1000;

/** Scales a floating-point rule specificity into a compact sortable integer index column. */
export function encodeSpecificityInt(specificity: number): number {
  return Math.round(specificity * SPECIFICITY_SCALE);
}

async function readFileSizeSafe(filePath: string): Promise<number> {
  if (filePath === ":memory:") return 0;
  const info = await stat(filePath);
  return info.size;
}

async function removeExistingSqliteFiles(filePath: string): Promise<void> {
  if (filePath === ":memory:") return;
  await mkdir(dirname(filePath), { recursive: true });
  await Promise.all([
    rm(filePath, { force: true }),
    rm(`${filePath}-wal`, { force: true }),
    rm(`${filePath}-shm`, { force: true })
  ]);
}

/**
 * Bulk-writes a complete `KnowledgePack` into a binary-indexed SQLite Model Database.
 * Stores ZERO JSON text — every payload column is a compact binary BLOB referencing the
 * shared `symbols` table. Defers index creation until after the bulk transaction for speed.
 */
export async function writeKnowledgePackToModelDb(
  input: WriteKnowledgePackToModelDbInput
): Promise<ModelDbMeta> {
  const pack = knowledgePackSchema.parse(input.pack);
  const digest = pack.digest ?? computeKnowledgePackDigest(pack);
  const useBulkPragmas = input.bulkMode !== false;

  await removeExistingSqliteFiles(input.filePath);

  const handle = await openSqliteHandle(
    input.filePath,
    sqlite3.OPEN_READWRITE | sqlite3.OPEN_CREATE
  );

  let symbolCount = 0;

  try {
    if (useBulkPragmas) {
      await handle.exec(
        "PRAGMA synchronous = OFF; PRAGMA journal_mode = MEMORY; PRAGMA temp_store = MEMORY;"
      );
    }

    await handle.exec(`${MODEL_DB_TABLE_STATEMENTS.join(";\n")};`);

    const interner = createSymbolInterner();
    const stmtFact = await handle.prepare(
      `INSERT INTO facts (id, pred_id, arg0_id, arg1_id, layer, payload)
       VALUES (?, ?, ?, ?, ?, ?)`
    );
    const stmtLexicon = await handle.prepare(
      `INSERT INTO lexicon (id, concept_id, polarity, layer, payload)
       VALUES (?, ?, ?, ?, ?)`
    );
    const stmtLexToken = await handle.prepare(
      `INSERT INTO lexicon_tokens (token_id, entry_id, is_phrase)
       VALUES (?, ?, ?)`
    );
    const stmtRule = await handle.prepare(
      `INSERT INTO rules (
        id, kind, stratum, layer, grade, support_count, counterexample_count, specificity, payload
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const stmtTrigger = await handle.prepare(
      `INSERT INTO rule_triggers (trigger_kind, trigger_sym_id, rule_id)
       VALUES (?, ?, ?)`
    );
    const stmtSymbol = await handle.prepare(`INSERT INTO symbols (id, text) VALUES (?, ?)`);
    const stmtMeta = await handle.prepare(`INSERT INTO meta (key, value) VALUES (?, ?)`);

    try {
      await handle.run("BEGIN IMMEDIATE");

      const pending: Promise<unknown>[] = [];

      for (const fact of pack.facts) {
        const keys = extractFactIndexKeys(fact);
        const predId = interner.intern(keys.predicate);
        const arg0Id = keys.arg0 !== undefined ? interner.intern(keys.arg0) : null;
        const arg1Id = keys.arg1 !== undefined ? interner.intern(keys.arg1) : null;
        const payload = toSqliteBlob(encodeFactBinary(fact, interner));
        pending.push(
          stmtFact.run([
            fact.id,
            predId,
            arg0Id,
            arg1Id,
            encodeKnowledgeLayerCode(fact.layer),
            payload
          ])
        );
      }

      for (const entry of pack.lexicon) {
        const conceptId = interner.intern(entry.concept);
        const payload = toSqliteBlob(encodeLexiconBinary(entry, interner));
        pending.push(
          stmtLexicon.run([
            entry.id,
            conceptId,
            encodePolarityCode(entry.polarity),
            encodeKnowledgeLayerCode(entry.layer),
            payload
          ])
        );
        for (const tokenEntry of extractLexiconTokenKeys(entry)) {
          const tokenId = interner.intern(tokenEntry.token);
          pending.push(stmtLexToken.run([tokenId, entry.id, tokenEntry.isPhrase]));
        }
      }

      for (const rule of pack.rules) {
        const stratum = rule.kind === "fact" ? rule.stratum : 0;
        const payload = toSqliteBlob(encodeRuleBinary(rule, interner));
        pending.push(
          stmtRule.run([
            rule.id,
            encodeRuleKindCode(rule.kind),
            stratum,
            encodeKnowledgeLayerCode(rule.layer),
            encodeEvidenceGradeCode(rule.evidenceGrade),
            rule.provenance.supportCount,
            rule.provenance.logicalCounterexampleCount,
            encodeSpecificityInt(rule.provenance.specificity),
            payload
          ])
        );
        for (const trigger of extractRuleTriggers(rule)) {
          const symId = interner.intern(trigger.symbol);
          pending.push(stmtTrigger.run([trigger.triggerKind, symId, rule.id]));
        }
      }

      const symbols = interner.symbols();
      symbolCount = symbols.length;
      for (let symId = 0; symId < symbols.length; symId += 1) {
        const text = symbols[symId];
        if (text !== undefined) {
          pending.push(stmtSymbol.run([symId, text]));
        }
      }

      const metaRows: readonly (readonly [string, string])[] = [
        ["formatVersion", String(MODEL_DB_FORMAT_VERSION)],
        ["schemaVersion", pack.schemaVersion],
        ["packId", pack.id],
        ["version", pack.version],
        ["name", pack.name],
        ["layer", pack.layer],
        ["digest", digest],
        ["factCount", String(pack.facts.length)],
        ["lexiconCount", String(pack.lexicon.length)],
        ["ruleCount", String(pack.rules.length)],
        ["symbolCount", String(symbolCount)],
        ...(pack.environmentId !== undefined ? ([["environmentId", pack.environmentId]] as const) : []),
        ...(pack.description !== undefined ? ([["description", pack.description]] as const) : []),
        ...(pack.license !== undefined ? ([["license", pack.license]] as const) : [])
      ];

      for (const [key, value] of metaRows) {
        pending.push(stmtMeta.run([key, value]));
      }

      await Promise.all(pending);
      await handle.run("COMMIT");
    } catch (error) {
      await handle.run("ROLLBACK").catch(() => {
        /* best-effort: rollback after failed bulk transaction before rethrowing */
      });
      throw error;
    } finally {
      await Promise.all([
        stmtFact.finalize(),
        stmtLexicon.finalize(),
        stmtLexToken.finalize(),
        stmtRule.finalize(),
        stmtTrigger.finalize(),
        stmtSymbol.finalize(),
        stmtMeta.finalize()
      ]);
    }

    await handle.exec(`${MODEL_DB_INDEX_STATEMENTS.join(";\n")};`);

    if (useBulkPragmas) {
      await handle.exec("PRAGMA journal_mode = DELETE; PRAGMA synchronous = FULL;");
    }
  } finally {
    await handle.close();
  }

  const fileSizeBytes = await readFileSizeSafe(input.filePath);
  return {
    filePath: input.filePath,
    formatVersion: MODEL_DB_FORMAT_VERSION,
    packId: pack.id,
    version: pack.version,
    name: pack.name,
    layer: pack.layer,
    digest,
    ...(pack.environmentId !== undefined ? { environmentId: pack.environmentId } : {}),
    ...(pack.description !== undefined ? { description: pack.description } : {}),
    ...(pack.license !== undefined ? { license: pack.license } : {}),
    factCount: pack.facts.length,
    lexiconCount: pack.lexicon.length,
    ruleCount: pack.rules.length,
    symbolCount,
    fileSizeBytes
  };
}
