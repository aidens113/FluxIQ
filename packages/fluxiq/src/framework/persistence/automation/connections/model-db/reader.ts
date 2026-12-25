import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { openFxkmLayeredStore, type NativeFxkmStore } from "@fluxiq/fxkm";
import type {
  ConceptLexiconEntry,
  ConnectionRule,
  InspectorGraphSnapshot,
  KnowledgeFact,
  KnowledgeLayer
} from "@fluxiq/contracts/connections";
import {
  buildMetaFromFxkmStats,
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

/**
 * Opens a zero-copy `mmap` reader over a single `.fxkm` file or mutable L2.5 workspace store.
 */
export async function openModelDbReader(
  filePath: string,
  options: OpenModelDbReaderOptions = {}
): Promise<ModelDbReader> {
  const resolved = path.resolve(filePath);
  const isExistingFile = existsSync(resolved) && statSync(resolved).isFile();
  const isMutable = options.readonly === false;

  const store: NativeFxkmStore = isExistingFile
    ? openFxkmLayeredStore({
        l1Path: resolved,
        ...(isMutable ? { workspaceDir: resolveWorkspaceDirPath(resolved) } : {})
      })
    : openFxkmLayeredStore({
        workspaceDir: resolveWorkspaceDirPath(resolved)
      });

  const inferredLayer: KnowledgeLayer = isExistingFile ? "l1_global" : "l2_5_workspace";

  async function getMeta(): Promise<ModelDbMeta> {
    return buildMetaFromFxkmStats(filePath, store.getStats(), inferredLayer);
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
    input: ModelDbRuleTriggerQuery
  ): Promise<ConnectionRule[]> {
    return store
      .lookupRulesByTriggers(
        [...(input.goalPreds ?? [])],
        [...(input.predicates ?? [])],
        [...(input.actions ?? [])],
        [...(input.concepts ?? [])]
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
    input: ModelDbNeighborhoodInput
  ): Promise<InspectorGraphSnapshot> {
    const concept = input.focusId.startsWith("concept:")
      ? input.focusId.slice("concept:".length)
      : input.focusId;
    const hood = store.getNeighborhood(concept, input.depth, input.maxNodes);
    const meta = await getMeta();
    return buildSnapshotFromFxkmGraph({
      modelDigest: meta.digest,
      packIds: [meta.packId],
      nodes: hood.nodes,
      edges: hood.edges
    });
  }

  async function getLandmarkSubgraph(
    input: ModelDbLandmarkInput
  ): Promise<InspectorGraphSnapshot> {
    const maxEdges = Math.max(input.maxNodes * 4, 128);
    const lm = store.getLandmarks(input.maxNodes, maxEdges);
    const meta = await getMeta();
    return buildSnapshotFromFxkmGraph({
      modelDigest: meta.digest,
      packIds: [meta.packId],
      nodes: lm.nodes,
      edges: lm.edges
    });
  }

  return {
    getMeta,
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
