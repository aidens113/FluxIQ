import type { InspectorNodeKind } from "@fluxiq/contracts/connections";
import {
  decodeFactBinary,
  decodeLexiconBinary,
  decodeRuleBinary,
  encodeKnowledgeLayerCode,
  type BinarySymbolTable
} from "../../../../../runtime/connections/binary-codec/index.ts";
import { compareCodeUnits } from "./indexing.ts";
import { formatConceptNodeId, formatFactNodeLabel } from "./projection-nodes.ts";
import { fromSqliteBlob, type SqliteHandle } from "./schema.ts";
import type {
  ModelDbItemRecord,
  ModelDbMeta,
  ModelDbSearchHit,
  ModelDbSearchQuery,
  ModelDbSearchResult
} from "./types.ts";

type BlobRow = { readonly payload: Buffer };

function buildPlaceholders(count: number): string {
  return Array.from({ length: count }, () => "?").join(", ");
}

function hitKindPriority(kind: InspectorNodeKind): number {
  switch (kind) {
    case "concept":
      return 0;
    case "lexicon":
      return 1;
    case "fact_rule":
    case "transition_rule":
    case "method_rule":
      return 2;
    case "fact":
      return 3;
    default:
      return 4;
  }
}

function hitTextMatchRank(labelLower: string, rawText: string): number {
  if (labelLower === rawText || labelLower.startsWith(`${rawText}:`) || labelLower.startsWith(`${rawText} (`)) {
    return 0;
  }
  if (labelLower.startsWith(rawText)) return 1;
  if (labelLower.includes(rawText)) return 2;
  return 3;
}

function compareSearchHits(left: ModelDbSearchHit, right: ModelDbSearchHit, rawText: string): number {
  if (rawText.length === 0) return compareCodeUnits(left.id, right.id);
  const leftLower = left.label.toLowerCase();
  const rightLower = right.label.toLowerCase();
  const rankDelta = hitTextMatchRank(leftLower, rawText) - hitTextMatchRank(rightLower, rawText);
  if (rankDelta !== 0) return rankDelta;
  const kindDelta = hitKindPriority(left.kind) - hitKindPriority(right.kind);
  if (kindDelta !== 0) return kindDelta;
  const lenDelta = leftLower.length - rightLower.length;
  if (lenDelta !== 0) return lenDelta;
  return compareCodeUnits(left.id, right.id);
}

export interface SearchQueryContext {
  readonly handle: SqliteHandle;
  ensureSymbols(): Promise<{
    readonly table: BinarySymbolTable;
    readonly textToId: ReadonlyMap<string, number>;
  }>;
  getMeta(): Promise<ModelDbMeta>;
  lookupConceptRecord(conceptName: string): Promise<ModelDbItemRecord | undefined>;
}

/** Indexed search across symbols/concepts, facts, lexicon entries, and rules. */
export async function executeModelDbSearch(
  ctx: SearchQueryContext,
  query: ModelDbSearchQuery
): Promise<ModelDbSearchResult> {
  const { table } = await ctx.ensureSymbols();
  const limit = Math.max(0, Math.floor(query.limit));
  const offset = Math.max(0, Math.floor(query.offset ?? 0));
  const allowedKinds =
    query.kinds !== undefined ? new Set<InspectorNodeKind>(query.kinds) : undefined;
  const allowedLayerCodes =
    query.layers !== undefined
      ? query.layers.map((layer) => encodeKnowledgeLayerCode(layer))
      : undefined;
  const rawText = query.text?.trim().toLowerCase() ?? "";
  const hasSearchText = rawText.length > 0;
  const fetchBudget = Math.max(1, limit + offset);

  const hitsById = new Map<string, ModelDbSearchHit>();
  const buildLayerFilter = (alias?: string): string => {
    if (allowedLayerCodes === undefined || allowedLayerCodes.length === 0) {
      return "1 = 1";
    }
    const prefix = alias !== undefined ? `${alias}.` : "";
    return `${prefix}layer IN (${buildPlaceholders(allowedLayerCodes.length)})`;
  };
  const layerFilterSql = buildLayerFilter();
  const layerParams = allowedLayerCodes ?? [];

  let matchingSymIds: number[] = [];
  if (hasSearchText) {
    const symRows = await ctx.handle.all<{ id: number }>(
      `SELECT id FROM symbols
       WHERE lower(text) LIKE ?
       ORDER BY
         CASE
           WHEN lower(text) = ? THEN 0
           WHEN lower(text) LIKE ? THEN 1
           ELSE 2
         END ASC,
         length(text) ASC,
         id ASC
       LIMIT ?`,
      [`%${rawText}%`, rawText, `${rawText}%`, fetchBudget]
    );
    matchingSymIds = symRows.map((row) => row.id);
  }

  if (allowedKinds === undefined || allowedKinds.has("concept")) {
    const conceptIds = hasSearchText
      ? matchingSymIds
      : (
          await ctx.handle.all<{ sym_id: number }>(
            `SELECT DISTINCT arg0_id AS sym_id FROM facts WHERE arg0_id IS NOT NULL AND ${layerFilterSql}
             UNION
             SELECT DISTINCT concept_id AS sym_id FROM lexicon WHERE ${layerFilterSql}
             ORDER BY sym_id ASC LIMIT ?`,
            [...layerParams, ...layerParams, fetchBudget]
          )
        ).map((row) => row.sym_id);

    const meta = await ctx.getMeta();
    for (const symId of conceptIds) {
      const name = table.resolve(symId);
      const rec = await ctx.lookupConceptRecord(name);
      if (rec !== undefined && rec.kind === "concept") {
        if (query.layers !== undefined && !query.layers.includes(rec.layer)) continue;
        hitsById.set(rec.id, {
          id: rec.id,
          kind: "concept",
          label: rec.concept,
          layer: rec.layer,
          evidenceGrade: rec.evidenceGrade
        });
      } else if (!hasSearchText && query.layers === undefined) {
        hitsById.set(formatConceptNodeId(name), {
          id: formatConceptNodeId(name),
          kind: "concept",
          label: name,
          layer: meta.layer,
          evidenceGrade: "observed_fact"
        });
      }
    }
  }

  if (allowedKinds === undefined || allowedKinds.has("fact")) {
    const factRows = hasSearchText
      ? matchingSymIds.length > 0
        ? await ctx.handle.all<BlobRow>(
            `SELECT payload FROM facts
             WHERE (${layerFilterSql})
               AND (pred_id IN (${buildPlaceholders(matchingSymIds.length)})
                 OR arg0_id IN (${buildPlaceholders(matchingSymIds.length)})
                 OR arg1_id IN (${buildPlaceholders(matchingSymIds.length)})
                 OR lower(id) LIKE ?)
             ORDER BY id ASC LIMIT ?`,
            [
              ...layerParams,
              ...matchingSymIds,
              ...matchingSymIds,
              ...matchingSymIds,
              `%${rawText}%`,
              fetchBudget
            ]
          )
        : await ctx.handle.all<BlobRow>(
            `SELECT payload FROM facts WHERE (${layerFilterSql}) AND lower(id) LIKE ? ORDER BY id ASC LIMIT ?`,
            [...layerParams, `%${rawText}%`, fetchBudget]
          )
      : await ctx.handle.all<BlobRow>(
          `SELECT payload FROM facts WHERE ${layerFilterSql} ORDER BY id ASC LIMIT ?`,
          [...layerParams, fetchBudget]
        );

    for (const row of factRows) {
      const fact = decodeFactBinary(fromSqliteBlob(row.payload), table);
      hitsById.set(fact.id, {
        id: fact.id,
        kind: "fact",
        label: formatFactNodeLabel(fact.predicate, fact.args),
        layer: fact.layer,
        evidenceGrade: fact.evidenceGrade
      });
    }
  }

  if (allowedKinds === undefined || allowedKinds.has("lexicon")) {
    const lexRows = hasSearchText
      ? matchingSymIds.length > 0
        ? await ctx.handle.all<BlobRow>(
            `SELECT DISTINCT l.id, l.payload FROM lexicon l
             LEFT JOIN lexicon_tokens lt ON lt.entry_id = l.id
             WHERE (${buildLayerFilter("l")})
               AND (l.concept_id IN (${buildPlaceholders(matchingSymIds.length)})
                 OR lt.token_id IN (${buildPlaceholders(matchingSymIds.length)})
                 OR lower(l.id) LIKE ?)
             ORDER BY l.id ASC LIMIT ?`,
            [...layerParams, ...matchingSymIds, ...matchingSymIds, `%${rawText}%`, fetchBudget]
          )
        : await ctx.handle.all<BlobRow>(
            `SELECT payload FROM lexicon WHERE (${layerFilterSql}) AND lower(id) LIKE ? ORDER BY id ASC LIMIT ?`,
            [...layerParams, `%${rawText}%`, fetchBudget]
          )
      : await ctx.handle.all<BlobRow>(
          `SELECT payload FROM lexicon WHERE ${layerFilterSql} ORDER BY id ASC LIMIT ?`,
          [...layerParams, fetchBudget]
        );

    for (const row of lexRows) {
      const entry = decodeLexiconBinary(fromSqliteBlob(row.payload), table);
      hitsById.set(entry.id, {
        id: entry.id,
        kind: "lexicon",
        label: `${entry.concept}: ${entry.surfaceForms.join(", ")}`,
        layer: entry.layer,
        evidenceGrade: entry.evidenceGrade
      });
    }
  }

  const wantsRules =
    allowedKinds === undefined ||
    allowedKinds.has("fact_rule") ||
    allowedKinds.has("transition_rule") ||
    allowedKinds.has("method_rule");

  if (wantsRules) {
    const ruleRows = hasSearchText
      ? matchingSymIds.length > 0
        ? await ctx.handle.all<BlobRow>(
            `SELECT DISTINCT r.id, r.payload FROM rules r
             LEFT JOIN rule_triggers rt ON rt.rule_id = r.id
             WHERE (${buildLayerFilter("r")})
               AND (rt.trigger_sym_id IN (${buildPlaceholders(matchingSymIds.length)})
                 OR lower(r.id) LIKE ?)
             ORDER BY r.id ASC LIMIT ?`,
            [...layerParams, ...matchingSymIds, `%${rawText}%`, fetchBudget]
          )
        : await ctx.handle.all<BlobRow>(
            `SELECT payload FROM rules WHERE (${layerFilterSql}) AND lower(id) LIKE ? ORDER BY id ASC LIMIT ?`,
            [...layerParams, `%${rawText}%`, fetchBudget]
          )
      : await ctx.handle.all<BlobRow>(
          `SELECT payload FROM rules WHERE ${layerFilterSql} ORDER BY id ASC LIMIT ?`,
          [...layerParams, fetchBudget]
        );

    for (const row of ruleRows) {
      const rule = decodeRuleBinary(fromSqliteBlob(row.payload), table);
      const kind: InspectorNodeKind =
        rule.kind === "fact"
          ? "fact_rule"
          : rule.kind === "transition"
            ? "transition_rule"
            : "method_rule";
      if (allowedKinds !== undefined && !allowedKinds.has(kind)) continue;
      hitsById.set(rule.id, {
        id: rule.id,
        kind,
        label: rule.name ?? rule.id,
        layer: rule.layer,
        evidenceGrade: rule.evidenceGrade
      });
    }
  }

  const sorted = [...hitsById.values()].sort((left, right) => compareSearchHits(left, right, rawText));
  return {
    items: sorted.slice(offset, offset + limit),
    totalCount: sorted.length
  };
}
