import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { openFxkmLayeredStore, type NativeFxkmStore } from "@fluxiq/fxkm";
import type {
  ConceptLexiconEntry,
  ConnectionRule,
  InspectorGraphSnapshot,
  KnowledgeFact
} from "@fluxiq/contracts/connections";
import {
  buildLayeredStatsFromFxkm,
  buildSnapshotFromFxkmGraph,
  decodeFactFromFxkm,
  decodeLexiconFromFxkm,
  decodeRuleFromFxkm,
  findRuleRecordById,
  mapItemDetailFromFxkm,
  mapSearchHitFromFxkm,
  resolveWorkspaceDirPath
} from "./codec.ts";
import { expandQueryLexiconTokens } from "./indexing.ts";
import type {
  LayeredModelDatabase,
  LayeredModelStats,
  ModelDbItemRecord,
  ModelDbLandmarkInput,
  ModelDbNeighborhoodInput,
  ModelDbRuleTriggerQuery,
  ModelDbSearchQuery,
  ModelDbSearchResult,
  OpenLayeredModelDatabaseInput
} from "./types.ts";

/**
 * Opens a multi-layer `@fluxiq/fxkm` store (`L1 .fxkm + L2 .fxkm[] + L2.5 .fxkm/WAL`)
 * inside ONE native Rust handle with zero-copy `mmap`, strict `L3 > L2.5 > L2 > L1`
 * precedence, semantic-key deduplication, and explicit tombstones.
 */
export async function openLayeredModelDatabase(
  input: OpenLayeredModelDatabaseInput
): Promise<LayeredModelDatabase> {
  const globalPath = path.resolve(input.globalPath);
  const envPaths = (input.envPaths ?? []).map((entry) => path.resolve(entry));
  const l2Paths = [...envPaths];

  let workspaceDir: string | undefined;
  if (input.workspacePath !== undefined) {
    const resolvedWs = path.resolve(input.workspacePath);
    if (existsSync(resolvedWs) && statSync(resolvedWs).isFile()) {
      // Mount immutable L2.5 `.fxkm` pack last in `l2Paths` so `layers_desc` prioritizes it over L2 & L1.
      l2Paths.push(resolvedWs);
      const companionWal = resolveWorkspaceDirPath(resolvedWs);
      if (existsSync(companionWal)) {
        workspaceDir = companionWal;
      }
    } else {
      workspaceDir = resolveWorkspaceDirPath(resolvedWs);
    }
  }

  const store: NativeFxkmStore = openFxkmLayeredStore({
    l1Path: globalPath,
    ...(l2Paths.length > 0 ? { l2Paths } : {}),
    ...(workspaceDir !== undefined ? { workspaceDir } : {})
  });

  async function getStats(): Promise<LayeredModelStats> {
    return buildLayeredStatsFromFxkm({
      globalPath: input.globalPath,
      envPaths: input.envPaths ?? [],
      ...(input.workspacePath !== undefined ? { workspacePath: input.workspacePath } : {}),
      stats: store.getStats()
    });
  }

  async function lookupFactsByPredicateAndArg0(
    predicate: string,
    arg0: string
  ): Promise<KnowledgeFact[]> {
    return store.lookupFacts(predicate, arg0, 256).map(decodeFactFromFxkm);
  }

  async function lookupFactsForConcept(concept: string, limit?: number): Promise<KnowledgeFact[]> {
    return store.lookupFactsForConcept(concept, "both", undefined, limit).map(decodeFactFromFxkm);
  }

  async function lookupLexiconByTokens(
    tokens: readonly string[]
  ): Promise<ConceptLexiconEntry[]> {
    const expanded = expandQueryLexiconTokens(tokens);
    if (expanded.length === 0) return [];
    const grouped = store.lookupLexiconByTokens([...expanded], 64);
    const seen = new Set<string>();
    const out: ConceptLexiconEntry[] = [];
    for (const entries of Object.values(grouped)) {
      for (const raw of entries) {
        if (seen.has(raw.id)) continue;
        seen.add(raw.id);
        out.push(decodeLexiconFromFxkm(raw));
      }
    }
    return out;
  }

  async function lookupRulesByTriggers(
    query: ModelDbRuleTriggerQuery
  ): Promise<ConnectionRule[]> {
    return store
      .lookupRulesByTriggers(
        [...(query.goalPreds ?? [])],
        [...(query.predicates ?? [])],
        [...(query.actions ?? [])],
        [...(query.concepts ?? [])]
      )
      .map(decodeRuleFromFxkm);
  }

  async function getAllRules(): Promise<ConnectionRule[]> {
    return store.getAllRules(false).map(decodeRuleFromFxkm);
  }

  async function getItemById(id: string): Promise<ModelDbItemRecord | undefined> {
    const detail = store.getItemDetail(id);
    if (detail === null) {
      return findRuleRecordById(store.getAllRules(true), id);
    }
    if (detail.kind === "concept") {
      const concept = id.startsWith("concept:") ? id.slice("concept:".length) : id;
      const relatedFactIds = [
        ...detail.incoming.map((edge) => edge.id),
        ...detail.outgoing.map((edge) => edge.id)
      ];
      const lexIds = store.lookupLexiconByConcept(concept, 128).map((entry) => entry.id);
      return mapItemDetailFromFxkm(detail, relatedFactIds, lexIds);
    }
    return mapItemDetailFromFxkm(detail);
  }

  async function searchItems(query: ModelDbSearchQuery): Promise<ModelDbSearchResult> {
    const text = (query.text ?? "").trim();
    const limit = Math.max(0, Math.floor(query.limit));
    const offset = Math.max(0, Math.floor(query.offset ?? 0));
    const response = await store.searchAsync(text, limit, offset);
    const kindSet = query.kinds !== undefined ? new Set(query.kinds) : undefined;
    const layerSet = query.layers !== undefined ? new Set(query.layers) : undefined;
    const items = response.hits
      .map(mapSearchHitFromFxkm)
      .filter((hit) => (kindSet === undefined || kindSet.has(hit.kind)) && (layerSet === undefined || layerSet.has(hit.layer)));
    return {
      items,
      totalCount: items.length,
      totalCountEstimate: response.totalCountEstimate,
      isTruncated: response.isTruncated,
      mode: response.mode,
      elapsedUs: response.elapsedUs
    };
  }

  async function getNeighborhoodSubgraph(
    query: ModelDbNeighborhoodInput
  ): Promise<InspectorGraphSnapshot> {
    const concept = query.focusId.startsWith("concept:")
      ? query.focusId.slice("concept:".length)
      : query.focusId;
    const hood = store.getNeighborhood(concept, query.depth, query.maxNodes);
    const stats = await getStats();
    return buildSnapshotFromFxkmGraph({
      modelDigest: stats.combinedDigest,
      packIds: stats.packIds,
      nodes: hood.nodes,
      edges: hood.edges
    });
  }

  async function getLandmarkSubgraph(
    query: ModelDbLandmarkInput
  ): Promise<InspectorGraphSnapshot> {
    const maxEdges = Math.max(query.maxNodes * 4, 128);
    const lm = store.getLandmarks(query.maxNodes, maxEdges);
    const stats = await getStats();
    return buildSnapshotFromFxkmGraph({
      modelDigest: stats.combinedDigest,
      packIds: stats.packIds,
      nodes: lm.nodes,
      edges: lm.edges
    });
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
    getNativeStore: () => store,
    close: async () => {
      store.close();
    }
  };
}
