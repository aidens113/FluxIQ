import type {
  ConceptLexiconEntry,
  ConnectionRule,
  InspectorGraphSnapshot,
  KnowledgeFact,
  KnowledgeLayer
} from "@fluxiq/contracts/connections";
import {
  compareCodeUnits,
  compareLayerPrecedenceDesc,
  getLayerPrecedenceWeight
} from "./indexing.ts";
import { mergeInspectorSnapshots } from "./projection.ts";
import { openModelDbReader } from "./reader.ts";
import type {
  LayeredModelDatabase,
  LayeredModelStats,
  ModelDbItemRecord,
  ModelDbLandmarkInput,
  ModelDbMeta,
  ModelDbNeighborhoodInput,
  ModelDbReader,
  ModelDbRuleTriggerQuery,
  ModelDbSearchHit,
  ModelDbSearchQuery,
  ModelDbSearchResult,
  OpenLayeredModelDatabaseInput
} from "./types.ts";

interface MountedLayer {
  readonly mountOrder: number;
  readonly reader: ModelDbReader;
}

function mergeByPrecedence<T extends { readonly id: string; readonly layer: KnowledgeLayer }>(
  batches: readonly (readonly T[])[]
): T[] {
  const chosen = new Map<string, { readonly item: T; readonly mountIndex: number }>();

  for (let mountIndex = 0; mountIndex < batches.length; mountIndex += 1) {
    const batch = batches[mountIndex];
    if (batch === undefined) continue;
    for (const item of batch) {
      const existing = chosen.get(item.id);
      if (existing === undefined) {
        chosen.set(item.id, { item, mountIndex });
        continue;
      }
      const nextWeight = getLayerPrecedenceWeight(item.layer);
      const prevWeight = getLayerPrecedenceWeight(existing.item.layer);
      if (nextWeight > prevWeight || (nextWeight === prevWeight && mountIndex < existing.mountIndex)) {
        chosen.set(item.id, { item, mountIndex });
      }
    }
  }

  return [...chosen.values()]
    .map((entry) => entry.item)
    .sort((left, right) => {
      const layerDiff = compareLayerPrecedenceDesc(left.layer, right.layer);
      if (layerDiff !== 0) return layerDiff;
      return compareCodeUnits(left.id, right.id);
    });
}

/**
 * Opens separate SQLite Model Database files (`global-model.sqlite` READONLY, optional
 * `env-*.sqlite` READONLY, optional `workspace-*.sqlite` READWRITE) and merges indexed
 * queries in strict layer precedence order (`L3 > L2.5 > L2 > L1`).
 */
export async function openLayeredModelDatabase(
  input: OpenLayeredModelDatabaseInput
): Promise<LayeredModelDatabase> {
  const openedReaders: ModelDbReader[] = [];

  try {
    const mounts: MountedLayer[] = [];

    if (input.workspacePath !== undefined) {
      const workspaceReader = await openModelDbReader(input.workspacePath, { readonly: false });
      openedReaders.push(workspaceReader);
      mounts.push({ mountOrder: mounts.length, reader: workspaceReader });
    }

    const envPaths = input.envPaths ?? [];
    for (let index = envPaths.length - 1; index >= 0; index -= 1) {
      const envPath = envPaths[index];
      if (envPath === undefined) continue;
      const envReader = await openModelDbReader(envPath, { readonly: true });
      openedReaders.push(envReader);
      mounts.push({ mountOrder: mounts.length, reader: envReader });
    }

    const globalReader = await openModelDbReader(input.globalPath, { readonly: true });
    openedReaders.push(globalReader);
    mounts.push({ mountOrder: mounts.length, reader: globalReader });

    async function getStats(): Promise<LayeredModelStats> {
      const metas: ModelDbMeta[] = await Promise.all(
        mounts.map((mount) => mount.reader.getMeta())
      );
      const sortedMetas = [...metas].sort((left, right) =>
        compareLayerPrecedenceDesc(left.layer, right.layer)
      );

      let totalFacts = 0;
      let totalLexicon = 0;
      let totalRules = 0;
      let totalSymbols = 0;
      let totalFileSizeBytes = 0;
      const packIds: string[] = [];
      const digestParts: string[] = [];

      for (const meta of sortedMetas) {
        totalFacts += meta.factCount;
        totalLexicon += meta.lexiconCount;
        totalRules += meta.ruleCount;
        totalSymbols += meta.symbolCount;
        totalFileSizeBytes += meta.fileSizeBytes;
        packIds.push(meta.packId);
        digestParts.push(`${meta.packId}:${meta.digest}`);
      }

      return {
        layers: sortedMetas,
        totalFacts,
        totalLexicon,
        totalRules,
        totalSymbols,
        totalFileSizeBytes,
        packIds,
        combinedDigest: digestParts.join("|")
      };
    }

    async function lookupFactsByPredicateAndArg0(
      predicate: string,
      arg0: string
    ): Promise<KnowledgeFact[]> {
      const batches = await Promise.all(
        mounts.map((mount) => mount.reader.lookupFactsByPredicateAndArg0(predicate, arg0))
      );
      return mergeByPrecedence(batches);
    }

    async function lookupFactsForConcept(
      concept: string,
      limit?: number
    ): Promise<KnowledgeFact[]> {
      const batches = await Promise.all(
        mounts.map((mount) => mount.reader.lookupFactsForConcept(concept, limit))
      );
      const merged = mergeByPrecedence(batches);
      return limit !== undefined && limit >= 0 ? merged.slice(0, Math.floor(limit)) : merged;
    }

    async function lookupLexiconByTokens(
      tokens: readonly string[]
    ): Promise<ConceptLexiconEntry[]> {
      const batches = await Promise.all(
        mounts.map((mount) => mount.reader.lookupLexiconByTokens(tokens))
      );
      return mergeByPrecedence(batches);
    }

    async function lookupRulesByTriggers(
      query: ModelDbRuleTriggerQuery
    ): Promise<ConnectionRule[]> {
      const batches = await Promise.all(
        mounts.map((mount) => mount.reader.lookupRulesByTriggers(query))
      );
      return mergeByPrecedence(batches);
    }

    async function getAllRules(): Promise<ConnectionRule[]> {
      const batches = await Promise.all(mounts.map((mount) => mount.reader.getAllRules()));
      return mergeByPrecedence(batches);
    }

    async function getItemById(id: string): Promise<ModelDbItemRecord | undefined> {
      const results = await Promise.all(mounts.map((mount) => mount.reader.getItemById(id)));
      const found = results.filter((item): item is ModelDbItemRecord => item !== undefined);
      if (found.length === 0) return undefined;

      const conceptRecords = found.filter(
        (item): item is Extract<ModelDbItemRecord, { readonly kind: "concept" }> =>
          item.kind === "concept"
      );
      if (conceptRecords.length === found.length && conceptRecords.length > 0) {
        const sortedConcepts = [...conceptRecords].sort((left, right) =>
          compareLayerPrecedenceDesc(left.layer, right.layer)
        );
        const primary = sortedConcepts[0];
        if (primary === undefined) return undefined;
        const factIds = new Set<string>();
        const lexiconIds = new Set<string>();
        for (const rec of sortedConcepts) {
          for (const factId of rec.relatedFactIds) factIds.add(factId);
          for (const lexId of rec.lexiconEntryIds) lexiconIds.add(lexId);
        }
        return {
          kind: "concept",
          id: primary.id,
          layer: primary.layer,
          evidenceGrade: primary.evidenceGrade,
          concept: primary.concept,
          relatedFactIds: [...factIds].sort(compareCodeUnits),
          lexiconEntryIds: [...lexiconIds].sort(compareCodeUnits)
        };
      }

      const sortedItems = [...found].sort((left, right) =>
        compareLayerPrecedenceDesc(left.layer, right.layer)
      );
      return sortedItems[0];
    }

    async function searchItems(query: ModelDbSearchQuery): Promise<ModelDbSearchResult> {
      const limit = Math.max(0, Math.floor(query.limit));
      const offset = Math.max(0, Math.floor(query.offset ?? 0));
      const perLayerLimit = Math.max(1, limit + offset);

      const results = await Promise.all(
        mounts.map((mount) =>
          mount.reader.searchItems({
            ...query,
            limit: perLayerLimit,
            offset: 0
          })
        )
      );

      const merged = mergeByPrecedence<ModelDbSearchHit>(results.map((result) => result.items));
      return {
        items: merged.slice(offset, offset + limit),
        totalCount: merged.length
      };
    }

    async function getNeighborhoodSubgraph(
      query: ModelDbNeighborhoodInput
    ): Promise<InspectorGraphSnapshot> {
      const [stats, snapshots] = await Promise.all([
        getStats(),
        Promise.all(mounts.map((mount) => mount.reader.getNeighborhoodSubgraph(query)))
      ]);
      const focusNodeId = query.focusId.startsWith("concept:")
        ? query.focusId
        : `concept:${query.focusId}`;
      return mergeInspectorSnapshots({
        snapshots,
        maxNodes: query.maxNodes,
        combinedDigest: stats.combinedDigest,
        packIds: stats.packIds,
        priorityNodeIds: [query.focusId, focusNodeId]
      });
    }

    async function getLandmarkSubgraph(
      query: ModelDbLandmarkInput
    ): Promise<InspectorGraphSnapshot> {
      const [stats, snapshots] = await Promise.all([
        getStats(),
        Promise.all(mounts.map((mount) => mount.reader.getLandmarkSubgraph(query)))
      ]);
      return mergeInspectorSnapshots({
        snapshots,
        maxNodes: query.maxNodes,
        combinedDigest: stats.combinedDigest,
        packIds: stats.packIds
      });
    }

    async function close(): Promise<void> {
      const outcomes = await Promise.allSettled(mounts.map((mount) => mount.reader.close()));
      const rejected = outcomes.find(
        (outcome): outcome is PromiseRejectedResult => outcome.status === "rejected"
      );
      if (rejected !== undefined) {
        throw rejected.reason;
      }
    }

    return {
      getStats,
      lookupFactsByPredicateAndArg0,
      lookupFactsForConcept,
      lookupLexiconByTokens,
      lookupRulesByTriggers,
      getAllRules,
      getItemById,
      searchItems,
      getNeighborhoodSubgraph,
      getLandmarkSubgraph,
      close
    };
  } catch (error) {
    await Promise.allSettled(openedReaders.map((reader) => reader.close()));
    throw error;
  }
}
