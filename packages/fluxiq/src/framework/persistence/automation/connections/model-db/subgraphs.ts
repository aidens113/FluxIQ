import type {
  ConceptLexiconEntry,
  ConnectionRule,
  InspectorGraphSnapshot,
  KnowledgeFact
} from "@fluxiq/contracts/connections";
import {
  decodeFactBinary,
  decodeLexiconBinary,
  decodeRuleBinary,
  encodeKnowledgeLayerCode,
  type BinarySymbolTable
} from "../../../../../runtime/connections/binary-codec/index.ts";
import { extractFactIndexKeys, extractRuleTriggers } from "./indexing.ts";
import { formatConceptNodeId } from "./projection-nodes.ts";
import { projectSliceToInspectorSnapshot } from "./projection.ts";
import { fromSqliteBlob, type SqliteHandle } from "./schema.ts";
import type {
  ModelDbLandmarkInput,
  ModelDbMeta,
  ModelDbNeighborhoodInput,
  ModelDbReader
} from "./types.ts";

export interface SubgraphQueryContext {
  readonly handle: SqliteHandle;
  readonly reader: Pick<
    ModelDbReader,
    | "getMeta"
    | "getItemById"
    | "lookupFactsForConcept"
    | "lookupRulesByTriggers"
    | "searchItems"
  >;
  ensureSymbols(): Promise<{
    readonly table: BinarySymbolTable;
    readonly textToId: ReadonlyMap<string, number>;
  }>;
}

type BlobRow = { readonly payload: Buffer };

function buildPlaceholders(count: number): string {
  return Array.from({ length: count }, () => "?").join(", ");
}

async function fetchLexiconByConceptIds(
  ctx: SubgraphQueryContext,
  conceptIds: readonly number[],
  limit: number
): Promise<ConceptLexiconEntry[]> {
  if (conceptIds.length === 0 || limit <= 0) return [];
  const { table } = await ctx.ensureSymbols();
  const rows = await ctx.handle.all<BlobRow>(
    `SELECT payload FROM lexicon WHERE concept_id IN (${buildPlaceholders(conceptIds.length)}) ORDER BY id ASC LIMIT ?`,
    [...conceptIds, limit]
  );
  return rows.map((row) => decodeLexiconBinary(fromSqliteBlob(row.payload), table));
}

function collectConceptsFromFact(fact: KnowledgeFact, target: Set<string>): void {
  const keys = extractFactIndexKeys(fact);
  if (keys.arg0 !== undefined) target.add(keys.arg0);
  if (keys.arg1 !== undefined) target.add(keys.arg1);
}

/** Projects a 1-hop or 2-hop neighborhood around any focus item into an `InspectorGraphSnapshot`. */
export async function queryNeighborhoodSubgraph(
  ctx: SubgraphQueryContext,
  input: ModelDbNeighborhoodInput
): Promise<InspectorGraphSnapshot> {
  const meta = await ctx.reader.getMeta();
  const maxNodes = Math.max(1, Math.floor(input.maxNodes));
  const item = await ctx.reader.getItemById(input.focusId);

  if (item === undefined) {
    return projectSliceToInspectorSnapshot({
      modelDigest: meta.digest,
      packIds: [meta.packId],
      facts: [],
      lexicon: [],
      rules: [],
      maxNodes
    });
  }

  const factsById = new Map<string, KnowledgeFact>();
  const lexiconById = new Map<string, ConceptLexiconEntry>();
  const rulesById = new Map<string, ConnectionRule>();
  const frontierConcepts = new Set<string>();
  const visitedConcepts = new Set<string>();

  if (item.kind === "concept") {
    frontierConcepts.add(item.concept);
  } else if (item.kind === "fact") {
    factsById.set(item.fact.id, item.fact);
    collectConceptsFromFact(item.fact, frontierConcepts);
  } else if (item.kind === "lexicon") {
    lexiconById.set(item.entry.id, item.entry);
    frontierConcepts.add(item.entry.concept);
    for (const neg of item.entry.negatesConcepts ?? []) {
      frontierConcepts.add(neg);
    }
  } else {
    rulesById.set(item.rule.id, item.rule);
    for (const trigger of extractRuleTriggers(item.rule)) {
      if (trigger.triggerKind === 2) {
        frontierConcepts.add(trigger.symbol);
      }
    }
  }

  const { textToId } = await ctx.ensureSymbols();
  const hopCount = input.depth;

  for (let hop = 0; hop < hopCount; hop += 1) {
    const batch = [...frontierConcepts].filter((concept) => !visitedConcepts.has(concept));
    if (batch.length === 0) break;
    frontierConcepts.clear();

    const conceptIds: number[] = [];
    for (const concept of batch) {
      visitedConcepts.add(concept);
      const symId = textToId.get(concept);
      if (symId !== undefined) conceptIds.push(symId);
    }

    const perConceptFactBudget = Math.max(1, Math.ceil(maxNodes / Math.max(1, batch.length)));
    for (const concept of batch) {
      const facts = await ctx.reader.lookupFactsForConcept(concept, perConceptFactBudget);
      for (const fact of facts) {
        factsById.set(fact.id, fact);
        collectConceptsFromFact(fact, frontierConcepts);
      }
    }

    const lexEntries = await fetchLexiconByConceptIds(ctx, conceptIds, maxNodes);
    for (const entry of lexEntries) {
      lexiconById.set(entry.id, entry);
      frontierConcepts.add(entry.concept);
      for (const neg of entry.negatesConcepts ?? []) {
        frontierConcepts.add(neg);
      }
    }

    const matchingRules = await ctx.reader.lookupRulesByTriggers({ concepts: batch });
    for (const rule of matchingRules) {
      rulesById.set(rule.id, rule);
    }
  }

  const resolvedFocusId = item.kind === "concept" ? formatConceptNodeId(item.concept) : item.id;
  return projectSliceToInspectorSnapshot({
    modelDigest: meta.digest,
    packIds: [meta.packId],
    facts: [...factsById.values()],
    lexicon: [...lexiconById.values()],
    rules: [...rulesById.values()],
    priorityNodeIds: [resolvedFocusId],
    maxNodes
  });
}

/** Projects a curated top-degree landmark + rules subgraph for instant viewer startup. */
export async function queryLandmarkSubgraph(
  ctx: SubgraphQueryContext,
  input: ModelDbLandmarkInput
): Promise<InspectorGraphSnapshot> {
  const meta: ModelDbMeta = await ctx.reader.getMeta();
  const maxNodes = Math.max(1, Math.floor(input.maxNodes));

  if (input.layers !== undefined && !input.layers.includes(meta.layer)) {
    return projectSliceToInspectorSnapshot({
      modelDigest: meta.digest,
      packIds: [meta.packId],
      facts: [],
      lexicon: [],
      rules: [],
      maxNodes,
      ...(input.kinds !== undefined ? { kinds: input.kinds } : {}),
      layers: input.layers
    });
  }

  if (input.search !== undefined && input.search.trim().length > 0) {
    return querySearchBackedLandmark(ctx, meta, input, maxNodes);
  }

  const { table } = await ctx.ensureSymbols();
  const layerCodes =
    input.layers !== undefined ? input.layers.map((layer) => encodeKnowledgeLayerCode(layer)) : undefined;
  const layerClause =
    layerCodes !== undefined && layerCodes.length > 0
      ? `WHERE layer IN (${buildPlaceholders(layerCodes.length)})`
      : "";
  const layerParams = layerCodes ?? [];

  const ruleRows = await ctx.handle.all<BlobRow>(
    `SELECT payload FROM rules ${layerClause} ORDER BY support_count DESC, id ASC LIMIT ?`,
    [...layerParams, maxNodes]
  );
  const rules = ruleRows.map((row) => decodeRuleBinary(fromSqliteBlob(row.payload), table));

  const degreeRows = await ctx.handle.all<{ sym_id: number; deg: number }>(
    `SELECT sym_id, SUM(cnt) AS deg FROM (
      SELECT arg0_id AS sym_id, COUNT(*) AS cnt FROM facts ${layerClause} GROUP BY arg0_id
      UNION ALL
      SELECT arg1_id AS sym_id, COUNT(*) AS cnt FROM facts ${layerClause} GROUP BY arg1_id
      UNION ALL
      SELECT concept_id AS sym_id, COUNT(*) AS cnt FROM lexicon ${layerClause} GROUP BY concept_id
    )
    WHERE sym_id IS NOT NULL
    GROUP BY sym_id
    ORDER BY deg DESC, sym_id ASC
    LIMIT ?`,
    [...layerParams, ...layerParams, ...layerParams, maxNodes]
  );

  const topSymIds = degreeRows.map((row) => row.sym_id);
  const priorityNodeIds: string[] = [
    ...rules.map((rule) => rule.id),
    ...topSymIds.map((symId) => formatConceptNodeId(table.resolve(symId)))
  ];

  let facts: KnowledgeFact[] = [];
  let lexicon: ConceptLexiconEntry[] = [];

  if (topSymIds.length > 0) {
    const placeholders = buildPlaceholders(topSymIds.length);
    const factRows = await ctx.handle.all<BlobRow>(
      `SELECT payload FROM facts
       WHERE arg0_id IN (${placeholders}) AND (arg1_id IN (${placeholders}) OR arg1_id IS NULL)
       ORDER BY id ASC LIMIT ?`,
      [...topSymIds, ...topSymIds, maxNodes]
    );
    facts = factRows.map((row) => decodeFactBinary(fromSqliteBlob(row.payload), table));

    if (facts.length === 0) {
      const fallbackFactRows = await ctx.handle.all<BlobRow>(
        `SELECT payload FROM facts
         WHERE arg0_id IN (${placeholders}) OR arg1_id IN (${placeholders})
         ORDER BY id ASC LIMIT ?`,
        [...topSymIds, ...topSymIds, maxNodes]
      );
      facts = fallbackFactRows.map((row) => decodeFactBinary(fromSqliteBlob(row.payload), table));
    }

    lexicon = await fetchLexiconByConceptIds(ctx, topSymIds, maxNodes);
  }

  return projectSliceToInspectorSnapshot({
    modelDigest: meta.digest,
    packIds: [meta.packId],
    facts,
    lexicon,
    rules,
    priorityNodeIds,
    maxNodes,
    ...(input.kinds !== undefined ? { kinds: input.kinds } : {}),
    ...(input.layers !== undefined ? { layers: input.layers } : {})
  });
}

async function querySearchBackedLandmark(
  ctx: SubgraphQueryContext,
  meta: ModelDbMeta,
  input: ModelDbLandmarkInput,
  maxNodes: number
): Promise<InspectorGraphSnapshot> {
  const result = await ctx.reader.searchItems({
    ...(input.search !== undefined ? { text: input.search } : {}),
    ...(input.kinds !== undefined ? { kinds: input.kinds } : {}),
    ...(input.layers !== undefined ? { layers: input.layers } : {}),
    limit: maxNodes
  });

  const factsById = new Map<string, KnowledgeFact>();
  const lexiconById = new Map<string, ConceptLexiconEntry>();
  const rulesById = new Map<string, ConnectionRule>();
  const priorityNodeIds: string[] = [];

  for (const hit of result.items) {
    priorityNodeIds.push(hit.id);
    const resolved = await ctx.reader.getItemById(hit.id);
    if (resolved === undefined) continue;
    if (resolved.kind === "fact") {
      factsById.set(resolved.fact.id, resolved.fact);
    } else if (resolved.kind === "lexicon") {
      lexiconById.set(resolved.entry.id, resolved.entry);
    } else if (resolved.kind === "concept") {
      const conceptFacts = await ctx.reader.lookupFactsForConcept(resolved.concept, maxNodes);
      for (const fact of conceptFacts) {
        factsById.set(fact.id, fact);
      }
    } else {
      rulesById.set(resolved.rule.id, resolved.rule);
    }
  }

  return projectSliceToInspectorSnapshot({
    modelDigest: meta.digest,
    packIds: [meta.packId],
    facts: [...factsById.values()],
    lexicon: [...lexiconById.values()],
    rules: [...rulesById.values()],
    priorityNodeIds,
    maxNodes,
    ...(input.kinds !== undefined ? { kinds: input.kinds } : {}),
    ...(input.layers !== undefined ? { layers: input.layers } : {})
  });
}
