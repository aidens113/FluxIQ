/** Public TypeScript contracts for the `@fluxiq/fxkm` native Rust engine. */

export type FxkmKnowledgeLayer =
  | "l1_global"
  | "l2_environment"
  | "l2_5_workspace"
  | "l3_task";

export type FxkmEvidenceGrade =
  | "observed_fact"
  | "promoted"
  | "validated"
  | "corroborated"
  | "hypothesis"
  | "linguistic_hypothesis"
  | "needs_refinement"
  | "refuted";

export type FxkmTruthValue = "true" | "false" | "unknown";
export type FxkmPolarity = "positive" | "negative" | "neutral";
export type FxkmPartOfSpeech = "verb" | "noun" | "adjective" | "adverb" | "phrase" | "symbol";
export type FxkmRuleKind = "fact" | "transition" | "method";

export interface FxkmBuildOptions {
  layer?: FxkmKnowledgeLayer;
  withTrigram?: boolean;
  withProvenance?: boolean;
  trigramMaxTail?: number;
  memBudgetMb?: number;
  scratchDir?: string;
  cyclesQuarantined?: boolean;
}

export interface FxkmBuildResult {
  fileSize: number;
  symCount: number;
  factCount: number;
  lexCount: number;
  ruleCount: number;
  digestHex: string;
  taxonomyNodeCount: number;
  taxonomyEdgeCount: number;
  taxonomySccCount: number;
  taxonomyNontrivialSccs: number;
  taxonomyLargestSccSize: number;
  taxonomyCyclicNodeCount: number;
}

export interface FxkmFactInput {
  predicate: string;
  arg0: string;
  arg1?: string;
  layer?: FxkmKnowledgeLayer;
  evidenceGrade: FxkmEvidenceGrade;
  truth?: FxkmTruthValue;
  extrasJson?: string;
  source?: string;
  license?: string;
  metadataJson?: string;
}

export interface FxkmLexiconInput {
  concept: string;
  surfaceForms: string[];
  polarity: FxkmPolarity;
  partOfSpeech?: FxkmPartOfSpeech;
  layer?: FxkmKnowledgeLayer;
  evidenceGrade: FxkmEvidenceGrade;
  matchWeight?: number;
  negatesConcepts?: string[];
  synonyms?: string[];
  source?: string;
  license?: string;
  metadataJson?: string;
}

export interface FxkmRuleInput {
  ruleId: string;
  name: string;
  kind: FxkmRuleKind;
  layer?: FxkmKnowledgeLayer;
  evidenceGrade: FxkmEvidenceGrade;
  enabled?: boolean;
  goalPreds?: string[];
  whenPreds?: string[];
  actions?: string[];
  concepts?: string[];
  bodyJson: string;
  source?: string;
  license?: string;
  metadataJson?: string;
}

export interface FxkmOpenOptions {
  l1Path?: string;
  l2Paths?: string[];
  workspaceDir?: string;
}

export interface FxkmSymbolRef {
  layer: number;
  symId: number;
}

export interface FxkmFact {
  id: string;
  semKeyHex: string;
  predicate: string;
  arg0: string;
  arg1?: string;
  layer: FxkmKnowledgeLayer;
  evidenceGrade: FxkmEvidenceGrade;
  truth: FxkmTruthValue;
  hasExtra: boolean;
  extrasJson?: string;
}

export interface FxkmLexiconEntry {
  id: string;
  concept: string;
  surfaceForms: string[];
  polarity: FxkmPolarity;
  partOfSpeech: FxkmPartOfSpeech | null;
  layer: FxkmKnowledgeLayer;
  evidenceGrade: FxkmEvidenceGrade;
  matchWeight: number;
  negatesConcepts: string[];
  synonyms: string[];
}

export interface FxkmRule {
  id: string;
  ruleId: string;
  name: string;
  kind: FxkmRuleKind;
  layer: FxkmKnowledgeLayer;
  evidenceGrade: FxkmEvidenceGrade;
  enabled: boolean;
  bodyJson: string;
}

export interface FxkmSearchHit {
  id: string;
  kind: string;
  label: string;
  layer: FxkmKnowledgeLayer;
  evidenceGrade: FxkmEvidenceGrade;
  importanceScore: number;
  degIn: number;
  degOut: number;
  lexCount: number;
}

export interface FxkmSearchResponse {
  hits: FxkmSearchHit[];
  totalCountEstimate: number;
  isTruncated: boolean;
  mode: string;
  elapsedUs: number;
}

export interface FxkmGraphNode {
  id: string;
  label: string;
  layer: FxkmKnowledgeLayer;
  evidenceGrade: FxkmEvidenceGrade;
  importanceScore: number;
  degIn: number;
  degOut: number;
  lexCount: number;
}

export interface FxkmGraphEdge {
  id: string;
  source: string;
  target: string;
  predicate: string;
  layer: FxkmKnowledgeLayer;
  evidenceGrade: FxkmEvidenceGrade;
  truth: FxkmTruthValue;
}

export interface FxkmLandmarkResponse {
  nodes: FxkmGraphNode[];
  edges: FxkmGraphEdge[];
  ruleCount: number;
  elapsedUs: number;
}

export interface FxkmNeighborhoodResponse {
  center: string;
  nodes: FxkmGraphNode[];
  edges: FxkmGraphEdge[];
  elapsedUs: number;
}

export interface FxkmItemDetail {
  id: string;
  kind: string;
  layer: FxkmKnowledgeLayer;
  evidenceGrade: FxkmEvidenceGrade;
  payloadJson: string;
  source?: string;
  license?: string;
  metadataJson?: string;
  incoming: FxkmGraphEdge[];
  outgoing: FxkmGraphEdge[];
  elapsedUs: number;
}

export interface FxkmLayerFileStats {
  symCount: number;
  factCount: number;
  lexCount: number;
  ruleCount: number;
  fileBytes: number;
  digestHex: string;
  formatVersion: number;
}

export interface FxkmStoreStats {
  layersMounted: number;
  l1Syms: number;
  l1Facts: number;
  l1Lexicon: number;
  l1Rules: number;
  l1FileBytes: number;
  l1FormatVersion: number;
  l1DigestHex: string;
  l2Count: number;
  l2DigestHexes: string[];
  l2LayerStats: FxkmLayerFileStats[];
  l25BaseSyms: number;
  l25BaseFacts: number;
  l25BaseLexicon: number;
  l25BaseRules: number;
  l25BaseFileBytes: number;
  l25BaseDigestHex?: string;
  l25WalFacts: number;
  l25WalLexicon: number;
  l25WalRules: number;
  l25Tombstones: number;
  l25WalBytes: number;
  workspaceEpoch: number;
  totalFileBytes: number;
}

export interface FxkmUpsertResult {
  id: string;
  semKeyHex: string;
}

export interface NativeFxkmBuilder {
  pushFact(fact: FxkmFactInput): number;
  pushLexicon(entry: FxkmLexiconInput): number;
  pushRule(rule: FxkmRuleInput): number;
  finish(outPath: string): FxkmBuildResult;
}

export interface NativeFxkmStore {
  close(): void;
  resolveSymbol(text: string): FxkmSymbolRef | null;
  isSubtypeOf(child: string, ancestor: string): boolean;
  isSubtypeBatch(flatPairs: string[]): boolean[];
  lookupFacts(predicate: string, arg0?: string, limit?: number): FxkmFact[];
  isPredicateSparseOrAbsent(predicate: string): boolean;
  lookupFactsForConcept(
    concept: string,
    direction?: string,
    predicate?: string,
    limit?: number
  ): FxkmFact[];
  lookupLexiconByConcept(concept: string, limit?: number): FxkmLexiconEntry[];
  lookupLexiconByTokens(
    tokens: string[],
    limitPerToken?: number
  ): Record<string, FxkmLexiconEntry[]>;
  getAllRules(includeDisabled?: boolean): FxkmRule[];
  lookupRulesByTriggers(
    goalPreds: string[],
    whenPreds: string[],
    actions: string[],
    concepts: string[]
  ): FxkmRule[];
  getStats(): FxkmStoreStats;
  search(query: string, limit?: number, offset?: number): FxkmSearchResponse;
  searchAsync(query: string, limit?: number, offset?: number): Promise<FxkmSearchResponse>;
  getLandmarks(limitConcepts?: number, limitEdges?: number): FxkmLandmarkResponse;
  getNeighborhood(concept: string, hops?: number, limit?: number): FxkmNeighborhoodResponse;
  getItemDetail(typedId: string): FxkmItemDetail | null;
  upsertFact(fact: FxkmFactInput): FxkmUpsertResult;
  tombstoneFact(predicate: string, arg0: string, arg1?: string, extrasJson?: string): string;
  upsertLexicon(entry: FxkmLexiconInput): FxkmUpsertResult;
  tombstoneLexicon(concept: string, primarySurface: string, polarity: FxkmPolarity): string;
  upsertRule(rule: FxkmRuleInput): FxkmUpsertResult;
  tombstoneRule(ruleId: string): string;
  compactL25(): string;
}

export interface FxkmSessionStats {
  l1Syms: number;
  l1Facts: number;
  l1Lexicon: number;
  l1Rules: number;
  l2Count: number;
  compiledRules: number;
  l25Facts: number;
  l25Tombstones: number;
  symCacheLen: number;
  symCacheHits: number;
  symCacheMisses: number;
  hasS10Mmap: boolean;
}

export interface FxkmSessionOpenOptions {
  enableSpeculative?: boolean;
}

export interface NativeFxkmSession {
  registerEnvironment(envBin: Uint8Array): number;
  registerGoal(goalBin: Uint8Array): number;
  decideStep(deltaBuf: Uint8Array): Buffer;
  checkpoint(): number;
  rollback(cp: number): void;
  recordActionAttempt(goalHandle: number, actionKey: string): void;
  setPredicateIncomplete(predicate: string, incomplete: boolean): void;
  warmHotSet(includeAllData?: boolean): number;
  getSessionStats(): FxkmSessionStats;
  close(): void;
}

export interface NativeFxkmBinding {
  FxkmBuilderHandle: new (options?: FxkmBuildOptions) => NativeFxkmBuilder;
  FxkmStoreHandle: {
    open(options: FxkmOpenOptions): NativeFxkmStore;
  };
  FxkmSessionHandle: {
    open(store: NativeFxkmStore, enableSpeculative?: boolean): NativeFxkmSession;
  };
}
