import type {
  ConceptLexiconEntry,
  ConnectionRule,
  EvidenceGrade,
  FactRule,
  InspectorGraphSnapshot,
  InspectorNodeKind,
  KnowledgeFact,
  KnowledgeLayer,
  KnowledgePack,
  MethodRule,
  TransitionRule
} from "@fluxiq/contracts/connections";

/** Summary metadata stored in a binary-indexed SQLite Model Database. */
export interface ModelDbMeta {
  readonly filePath: string;
  readonly formatVersion: number;
  readonly packId: string;
  readonly version: string;
  readonly name: string;
  readonly layer: KnowledgeLayer;
  readonly digest: string;
  readonly environmentId?: string;
  readonly description?: string;
  readonly license?: string;
  readonly factCount: number;
  readonly lexiconCount: number;
  readonly ruleCount: number;
  readonly symbolCount: number;
  readonly fileSizeBytes: number;
}

/** Single knowledge item resolved by ID from a Model Database. */
export type ModelDbItemRecord =
  | {
      readonly kind: "fact";
      readonly id: string;
      readonly layer: KnowledgeLayer;
      readonly fact: KnowledgeFact;
    }
  | {
      readonly kind: "lexicon";
      readonly id: string;
      readonly layer: KnowledgeLayer;
      readonly entry: ConceptLexiconEntry;
    }
  | {
      readonly kind: "fact_rule";
      readonly id: string;
      readonly layer: KnowledgeLayer;
      readonly rule: FactRule;
    }
  | {
      readonly kind: "transition_rule";
      readonly id: string;
      readonly layer: KnowledgeLayer;
      readonly rule: TransitionRule;
    }
  | {
      readonly kind: "method_rule";
      readonly id: string;
      readonly layer: KnowledgeLayer;
      readonly rule: MethodRule;
    }
  | {
      readonly kind: "concept";
      readonly id: string;
      readonly layer: KnowledgeLayer;
      readonly evidenceGrade: EvidenceGrade;
      readonly concept: string;
      readonly relatedFactIds: readonly string[];
      readonly lexiconEntryIds: readonly string[];
    };

/** Indexed trigger filter for querying matching rules via `rule_triggers`. */
export interface ModelDbRuleTriggerQuery {
  readonly actions?: readonly string[];
  readonly predicates?: readonly string[];
  readonly concepts?: readonly string[];
}

/** Indexed search parameters for querying symbols, concepts, facts, lexicon, and rules. */
export interface ModelDbSearchQuery {
  readonly text?: string;
  readonly kinds?: readonly InspectorNodeKind[];
  readonly layers?: readonly KnowledgeLayer[];
  readonly limit: number;
  readonly offset?: number;
}

/** Lightweight hit returned by `searchItems`. */
export interface ModelDbSearchHit {
  readonly id: string;
  readonly kind: InspectorNodeKind;
  readonly label: string;
  readonly layer: KnowledgeLayer;
  readonly evidenceGrade: EvidenceGrade;
}

/** Paginated search result returned by `searchItems`. */
export interface ModelDbSearchResult {
  readonly items: readonly ModelDbSearchHit[];
  readonly totalCount: number;
}

/** Parameters for projecting a 1-hop or 2-hop neighborhood subgraph around a focus item. */
export interface ModelDbNeighborhoodInput {
  readonly focusId: string;
  readonly depth: 1 | 2;
  readonly maxNodes: number;
}

/** Parameters for projecting a curated top-degree landmark and rule subgraph. */
export interface ModelDbLandmarkInput {
  readonly maxNodes: number;
  readonly layers?: readonly KnowledgeLayer[];
  readonly kinds?: readonly InspectorNodeKind[];
  readonly search?: string;
}

/** Input for bulk-writing a complete `KnowledgePack` to a binary-indexed SQLite file. */
export interface WriteKnowledgePackToModelDbInput {
  readonly filePath: string;
  readonly pack: KnowledgePack;
  readonly bulkMode?: boolean;
}

/** Optional initial metadata when opening a writable incremental WAL Model Database. */
export interface OpenModelDbWriterOptions {
  readonly packId?: string;
  readonly version?: string;
  readonly name?: string;
  readonly layer?: KnowledgeLayer;
  readonly environmentId?: string;
  readonly description?: string;
  readonly license?: string;
}

/** Incremental WAL writer handle for workspace or mutable Model Databases. */
export interface ModelDbWriter {
  upsertFact(fact: KnowledgeFact): Promise<void>;
  upsertLexicon(entry: ConceptLexiconEntry): Promise<void>;
  upsertRule(rule: ConnectionRule): Promise<void>;
  deleteFact(id: string): Promise<boolean>;
  deleteLexicon(id: string): Promise<boolean>;
  deleteRule(id: string): Promise<boolean>;
  setMeta(entries: Readonly<Record<string, string>>): Promise<void>;
  close(): Promise<void>;
}

/** Options for opening a single-file Model Database reader. */
export interface OpenModelDbReaderOptions {
  readonly readonly?: boolean;
}

/** High-speed binary-indexed reader for a single SQLite Model Database file. */
export interface ModelDbReader {
  getMeta(): Promise<ModelDbMeta>;
  lookupFactsByPredicateAndArg0(predicate: string, arg0: string): Promise<KnowledgeFact[]>;
  lookupFactsForConcept(concept: string, limit?: number): Promise<KnowledgeFact[]>;
  lookupLexiconByTokens(tokens: readonly string[]): Promise<ConceptLexiconEntry[]>;
  lookupRulesByTriggers(input: ModelDbRuleTriggerQuery): Promise<ConnectionRule[]>;
  getAllRules(): Promise<ConnectionRule[]>;
  getItemById(id: string): Promise<ModelDbItemRecord | undefined>;
  searchItems(query: ModelDbSearchQuery): Promise<ModelDbSearchResult>;
  getNeighborhoodSubgraph(input: ModelDbNeighborhoodInput): Promise<InspectorGraphSnapshot>;
  getLandmarkSubgraph(input: ModelDbLandmarkInput): Promise<InspectorGraphSnapshot>;
  close(): Promise<void>;
}

/** Input paths for opening a 3-layer Model Database (`L1 Global + L2 Env + L2.5 Workspace`). */
export interface OpenLayeredModelDatabaseInput {
  readonly globalPath: string;
  readonly envPaths?: readonly string[];
  readonly workspacePath?: string;
}

/** Aggregated statistics across all mounted layers of a `LayeredModelDatabase`. */
export interface LayeredModelStats {
  readonly layers: readonly ModelDbMeta[];
  readonly totalFacts: number;
  readonly totalLexicon: number;
  readonly totalRules: number;
  readonly totalSymbols: number;
  readonly totalFileSizeBytes: number;
  readonly packIds: readonly string[];
  readonly combinedDigest: string;
}

/** Unified multi-file query interface merging L3 > L2.5 > L2 > L1 binary-indexed SQLite DBs. */
export interface LayeredModelDatabase {
  getStats(): Promise<LayeredModelStats>;
  lookupFactsByPredicateAndArg0(predicate: string, arg0: string): Promise<KnowledgeFact[]>;
  lookupFactsForConcept(concept: string, limit?: number): Promise<KnowledgeFact[]>;
  lookupLexiconByTokens(tokens: readonly string[]): Promise<ConceptLexiconEntry[]>;
  lookupRulesByTriggers(input: ModelDbRuleTriggerQuery): Promise<ConnectionRule[]>;
  getAllRules(): Promise<ConnectionRule[]>;
  getItemById(id: string): Promise<ModelDbItemRecord | undefined>;
  searchItems(query: ModelDbSearchQuery): Promise<ModelDbSearchResult>;
  getNeighborhoodSubgraph(input: ModelDbNeighborhoodInput): Promise<InspectorGraphSnapshot>;
  getLandmarkSubgraph(input: ModelDbLandmarkInput): Promise<InspectorGraphSnapshot>;
  close(): Promise<void>;
}
