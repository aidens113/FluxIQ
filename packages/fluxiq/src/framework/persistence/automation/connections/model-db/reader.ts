import { stat } from "node:fs/promises";
import sqlite3 from "sqlite3";
import type {
  ConceptLexiconEntry,
  ConnectionRule,
  EvidenceGrade,
  InspectorGraphSnapshot,
  KnowledgeFact,
  KnowledgeLayer
} from "@fluxiq/contracts/connections";
import {
  createSymbolTable,
  decodeFactBinary,
  decodeLexiconBinary,
  decodeRuleBinary,
  type BinarySymbolTable
} from "../../../../../runtime/connections/binary-codec/index.ts";
import { expandQueryLexiconTokens, getLayerPrecedenceWeight } from "./indexing.ts";
import { formatConceptNodeId } from "./projection-nodes.ts";
import {
  MODEL_DB_FORMAT_VERSION,
  RULE_TRIGGER_KIND,
  fromSqliteBlob,
  openSqliteHandle,
  type SqliteHandle
} from "./schema.ts";
import { executeModelDbSearch } from "./search.ts";
import { queryLandmarkSubgraph, queryNeighborhoodSubgraph } from "./subgraphs.ts";
import type {
  ModelDbItemRecord,
  ModelDbLandmarkInput,
  ModelDbMeta,
  ModelDbNeighborhoodInput,
  ModelDbReader,
  ModelDbRuleTriggerQuery,
  ModelDbSearchQuery,
  ModelDbSearchResult,
  OpenModelDbReaderOptions
} from "./types.ts";

type BlobRow = { readonly payload: Buffer };

function buildPlaceholders(count: number): string {
  return Array.from({ length: count }, () => "?").join(", ");
}

function asKnowledgeLayer(raw: string | undefined): KnowledgeLayer {
  if (
    raw === "l1_global" ||
    raw === "l2_environment" ||
    raw === "l2_5_workspace" ||
    raw === "l3_task"
  ) {
    return raw;
  }
  return "l1_global";
}

/**
 * Opens a binary-indexed SQLite Model Database for high-speed indexed queries.
 * Defaults to `sqlite3.OPEN_READONLY`; pass `{ readonly: false }` for writable WAL databases.
 */
export async function openModelDbReader(
  filePath: string,
  options?: OpenModelDbReaderOptions
): Promise<ModelDbReader> {
  const isReadOnly = options?.readonly !== false;
  const mode = isReadOnly
    ? sqlite3.OPEN_READONLY
    : sqlite3.OPEN_READWRITE | sqlite3.OPEN_CREATE;

  const handle: SqliteHandle = await openSqliteHandle(filePath, mode);

  if (!isReadOnly) {
    await handle.exec("PRAGMA journal_mode = WAL;");
  }

  let symbolsLoaded = false;
  let idToText: string[] = [];
  let textToId = new Map<string, number>();
  let symbolTable: BinarySymbolTable = createSymbolTable(idToText);
  let cachedMeta: ModelDbMeta | undefined;

  async function loadAllSymbols(): Promise<void> {
    const rows = await handle.all<{ id: number; text: string }>(
      "SELECT id, text FROM symbols ORDER BY id ASC"
    );
    const nextArray: string[] = [];
    const nextMap = new Map<string, number>();
    for (const row of rows) {
      nextArray[row.id] = row.text;
      nextMap.set(row.text, row.id);
    }
    idToText = nextArray;
    textToId = nextMap;
    symbolTable = createSymbolTable(idToText);
    symbolsLoaded = true;
  }

  async function ensureSymbols(): Promise<{
    readonly table: BinarySymbolTable;
    readonly textToId: ReadonlyMap<string, number>;
  }> {
    if (!symbolsLoaded) {
      await loadAllSymbols();
    } else if (!isReadOnly) {
      const nextId = idToText.length;
      const added = await handle.all<{ id: number; text: string }>(
        "SELECT id, text FROM symbols WHERE id >= ? ORDER BY id ASC",
        [nextId]
      );
      if (added.length > 0) {
        for (const row of added) {
          idToText[row.id] = row.text;
          textToId.set(row.text, row.id);
        }
        symbolTable = createSymbolTable(idToText);
      }
    }
    return { table: symbolTable, textToId };
  }

  async function getMeta(): Promise<ModelDbMeta> {
    if (isReadOnly && cachedMeta !== undefined) {
      return cachedMeta;
    }
    const rows = await handle.all<{ key: string; value: string }>("SELECT key, value FROM meta");
    const map = new Map<string, string>();
    for (const row of rows) {
      map.set(row.key, row.value);
    }

    const fileSizeBytes = filePath === ":memory:" ? 0 : (await stat(filePath)).size;
    const factCountRaw = map.get("factCount");
    const lexiconCountRaw = map.get("lexiconCount");
    const ruleCountRaw = map.get("ruleCount");
    const symbolCountRaw = map.get("symbolCount");

    const factCount =
      factCountRaw !== undefined
        ? Number.parseInt(factCountRaw, 10)
        : ((await handle.get<{ count: number }>("SELECT COUNT(*) AS count FROM facts"))?.count ?? 0);
    const lexiconCount =
      lexiconCountRaw !== undefined
        ? Number.parseInt(lexiconCountRaw, 10)
        : ((await handle.get<{ count: number }>("SELECT COUNT(*) AS count FROM lexicon"))?.count ?? 0);
    const ruleCount =
      ruleCountRaw !== undefined
        ? Number.parseInt(ruleCountRaw, 10)
        : ((await handle.get<{ count: number }>("SELECT COUNT(*) AS count FROM rules"))?.count ?? 0);
    const symbolCount =
      symbolCountRaw !== undefined
        ? Number.parseInt(symbolCountRaw, 10)
        : ((await handle.get<{ count: number }>("SELECT COUNT(*) AS count FROM symbols"))?.count ?? 0);

    const environmentId = map.get("environmentId");
    const description = map.get("description");
    const license = map.get("license");

    const meta: ModelDbMeta = {
      filePath,
      formatVersion: Number.parseInt(
        map.get("formatVersion") ?? String(MODEL_DB_FORMAT_VERSION),
        10
      ),
      packId: map.get("packId") ?? "unknown",
      version: map.get("version") ?? "0.0.0",
      name: map.get("name") ?? "Model Database",
      layer: asKnowledgeLayer(map.get("layer")),
      digest: map.get("digest") ?? "0".repeat(64),
      ...(environmentId !== undefined ? { environmentId } : {}),
      ...(description !== undefined ? { description } : {}),
      ...(license !== undefined ? { license } : {}),
      factCount,
      lexiconCount,
      ruleCount,
      symbolCount,
      fileSizeBytes
    };

    if (isReadOnly) {
      cachedMeta = meta;
    }
    return meta;
  }

  async function lookupFactsByPredicateAndArg0(
    predicate: string,
    arg0: string
  ): Promise<KnowledgeFact[]> {
    const { table, textToId: symMap } = await ensureSymbols();
    const predId = symMap.get(predicate);
    const arg0Id = symMap.get(arg0);
    if (predId === undefined || arg0Id === undefined) return [];
    const rows = await handle.all<BlobRow>(
      `SELECT payload FROM facts WHERE pred_id = ? AND arg0_id = ? ORDER BY id ASC`,
      [predId, arg0Id]
    );
    return rows.map((row) => decodeFactBinary(fromSqliteBlob(row.payload), table));
  }

  async function lookupFactsForConcept(concept: string, limit?: number): Promise<KnowledgeFact[]> {
    const { table, textToId: symMap } = await ensureSymbols();
    const conceptId = symMap.get(concept);
    if (conceptId === undefined) return [];
    const hasLimit = limit !== undefined && limit >= 0;
    const sql = hasLimit
      ? `SELECT id, payload FROM facts WHERE arg0_id = ?
         UNION
         SELECT id, payload FROM facts WHERE arg1_id = ?
         ORDER BY id ASC LIMIT ?`
      : `SELECT id, payload FROM facts WHERE arg0_id = ?
         UNION
         SELECT id, payload FROM facts WHERE arg1_id = ?
         ORDER BY id ASC`;
    const params = hasLimit ? [conceptId, conceptId, Math.floor(limit)] : [conceptId, conceptId];
    const rows = await handle.all<BlobRow>(sql, params);
    return rows.map((row) => decodeFactBinary(fromSqliteBlob(row.payload), table));
  }

  async function lookupLexiconByTokens(
    tokens: readonly string[]
  ): Promise<ConceptLexiconEntry[]> {
    const expanded = expandQueryLexiconTokens(tokens);
    if (expanded.length === 0) return [];
    const { table, textToId: symMap } = await ensureSymbols();
    const tokenIds: number[] = [];
    for (const token of expanded) {
      const symId = symMap.get(token);
      if (symId !== undefined) tokenIds.push(symId);
    }
    if (tokenIds.length === 0) return [];
    const rows = await handle.all<BlobRow>(
      `SELECT DISTINCT l.id, l.payload
       FROM lexicon_tokens lt
       JOIN lexicon l ON l.id = lt.entry_id
       WHERE lt.token_id IN (${buildPlaceholders(tokenIds.length)})
       ORDER BY l.id ASC`,
      tokenIds
    );
    return rows.map((row) => decodeLexiconBinary(fromSqliteBlob(row.payload), table));
  }

  async function lookupRulesByTriggers(
    input: ModelDbRuleTriggerQuery
  ): Promise<ConnectionRule[]> {
    const { table, textToId: symMap } = await ensureSymbols();
    const clauses: string[] = [];
    const params: number[] = [];

    const appendGroup = (kindCode: number, values?: readonly string[]): void => {
      if (values === undefined || values.length === 0) return;
      const ids: number[] = [];
      for (const value of values) {
        const symId = symMap.get(value);
        if (symId !== undefined) ids.push(symId);
      }
      if (ids.length === 0) return;
      clauses.push(
        `(rt.trigger_kind = ? AND rt.trigger_sym_id IN (${buildPlaceholders(ids.length)}))`
      );
      params.push(kindCode, ...ids);
    };

    appendGroup(RULE_TRIGGER_KIND.action, input.actions);
    appendGroup(RULE_TRIGGER_KIND.predicate, input.predicates);
    appendGroup(RULE_TRIGGER_KIND.concept, input.concepts);

    if (clauses.length === 0) return [];
    const rows = await handle.all<BlobRow>(
      `SELECT DISTINCT r.id, r.payload
       FROM rule_triggers rt
       JOIN rules r ON r.id = rt.rule_id
       WHERE ${clauses.join(" OR ")}
       ORDER BY r.id ASC`,
      params
    );
    return rows.map((row) => decodeRuleBinary(fromSqliteBlob(row.payload), table));
  }

  async function getAllRules(): Promise<ConnectionRule[]> {
    const { table } = await ensureSymbols();
    const rows = await handle.all<BlobRow>("SELECT payload FROM rules ORDER BY id ASC");
    return rows.map((row) => decodeRuleBinary(fromSqliteBlob(row.payload), table));
  }

  async function lookupConceptRecord(conceptName: string): Promise<ModelDbItemRecord | undefined> {
    const { table, textToId: symMap } = await ensureSymbols();
    const conceptId = symMap.get(conceptName);
    if (conceptId === undefined) return undefined;

    const [factRows, lexRows] = await Promise.all([
      handle.all<{ id: string; payload: Buffer }>(
        `SELECT id, payload FROM facts WHERE arg0_id = ?
         UNION
         SELECT id, payload FROM facts WHERE arg1_id = ?
         ORDER BY id ASC`,
        [conceptId, conceptId]
      ),
      handle.all<{ id: string; payload: Buffer }>(
        `SELECT id, payload FROM lexicon WHERE concept_id = ? ORDER BY id ASC`,
        [conceptId]
      )
    ]);

    if (factRows.length === 0 && lexRows.length === 0) return undefined;

    let bestLayer: KnowledgeLayer = "l1_global";
    let bestGrade: EvidenceGrade = "observed_fact";
    const relatedFactIds: string[] = [];
    const lexiconEntryIds: string[] = [];

    for (const row of factRows) {
      relatedFactIds.push(row.id);
      const fact = decodeFactBinary(fromSqliteBlob(row.payload), table);
      if (getLayerPrecedenceWeight(fact.layer) >= getLayerPrecedenceWeight(bestLayer)) {
        bestLayer = fact.layer;
        bestGrade = fact.evidenceGrade;
      }
    }
    for (const row of lexRows) {
      lexiconEntryIds.push(row.id);
      const entry = decodeLexiconBinary(fromSqliteBlob(row.payload), table);
      if (getLayerPrecedenceWeight(entry.layer) >= getLayerPrecedenceWeight(bestLayer)) {
        bestLayer = entry.layer;
        bestGrade = entry.evidenceGrade;
      }
    }

    return {
      kind: "concept",
      id: formatConceptNodeId(conceptName),
      layer: bestLayer,
      evidenceGrade: bestGrade,
      concept: conceptName,
      relatedFactIds,
      lexiconEntryIds
    };
  }

  async function getItemById(id: string): Promise<ModelDbItemRecord | undefined> {
    if (id.startsWith("concept:")) {
      return lookupConceptRecord(id.slice("concept:".length));
    }

    const { table } = await ensureSymbols();

    const factRow = await handle.get<BlobRow>("SELECT payload FROM facts WHERE id = ?", [id]);
    if (factRow !== undefined) {
      const fact = decodeFactBinary(fromSqliteBlob(factRow.payload), table);
      return { kind: "fact", id: fact.id, layer: fact.layer, fact };
    }

    const lexRow = await handle.get<BlobRow>("SELECT payload FROM lexicon WHERE id = ?", [id]);
    if (lexRow !== undefined) {
      const entry = decodeLexiconBinary(fromSqliteBlob(lexRow.payload), table);
      return { kind: "lexicon", id: entry.id, layer: entry.layer, entry };
    }

    const ruleRow = await handle.get<BlobRow>("SELECT payload FROM rules WHERE id = ?", [id]);
    if (ruleRow !== undefined) {
      const rule = decodeRuleBinary(fromSqliteBlob(ruleRow.payload), table);
      if (rule.kind === "fact") {
        return { kind: "fact_rule", id: rule.id, layer: rule.layer, rule };
      }
      if (rule.kind === "transition") {
        return { kind: "transition_rule", id: rule.id, layer: rule.layer, rule };
      }
      return { kind: "method_rule", id: rule.id, layer: rule.layer, rule };
    }

    return lookupConceptRecord(id);
  }

  function searchItems(query: ModelDbSearchQuery): Promise<ModelDbSearchResult> {
    return executeModelDbSearch({ handle, ensureSymbols, getMeta, lookupConceptRecord }, query);
  }

  const reader: ModelDbReader = {
    getMeta,
    lookupFactsByPredicateAndArg0,
    lookupFactsForConcept,
    lookupLexiconByTokens,
    lookupRulesByTriggers,
    getAllRules,
    getItemById,
    searchItems,
    getNeighborhoodSubgraph(input: ModelDbNeighborhoodInput): Promise<InspectorGraphSnapshot> {
      return queryNeighborhoodSubgraph({ handle, reader, ensureSymbols }, input);
    },
    getLandmarkSubgraph(input: ModelDbLandmarkInput): Promise<InspectorGraphSnapshot> {
      return queryLandmarkSubgraph({ handle, reader, ensureSymbols }, input);
    },
    close(): Promise<void> {
      return handle.close();
    }
  };

  return reader;
}
