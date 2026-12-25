import { existsSync, statSync } from "node:fs";
import path from "node:path";
import type {
  FxkmFact,
  FxkmFactInput,
  FxkmGraphEdge,
  FxkmGraphNode,
  FxkmItemDetail,
  FxkmLexiconEntry,
  FxkmLexiconInput,
  FxkmRule,
  FxkmRuleInput,
  FxkmSearchHit,
  FxkmStoreStats
} from "@fluxiq/fxkm";
import {
  INSPECTOR_EDGE_KINDS,
  evidenceConfidenceScore,
  type ConceptLexiconEntry,
  type ConnectionRule,
  type EvidenceGrade,
  type FactTerm,
  type InspectorEdgeKind,
  type InspectorGraphEdge,
  type InspectorGraphNode,
  type InspectorGraphSnapshot,
  type InspectorNodeKind,
  type KnowledgeFact,
  type KnowledgeLayer
} from "@fluxiq/contracts/connections";
import { compareCodeUnits, extractRoleSplitRuleTriggers } from "./indexing.ts";
import { buildInspectorDimensionDescriptors } from "./projection-nodes.ts";
import type {
  LayeredModelStats,
  ModelDbItemRecord,
  ModelDbMeta,
  ModelDbSearchHit
} from "./types.ts";

const INSPECTOR_EDGE_KIND_SET: ReadonlySet<string> = new Set<string>(INSPECTOR_EDGE_KINDS);

const VALID_NODE_KINDS: ReadonlySet<string> = new Set<InspectorNodeKind>([
  "concept",
  "fact",
  "lexicon",
  "fact_rule",
  "transition_rule",
  "method_rule"
]);

interface FactExtrasEnvelope {
  readonly args?: readonly FactTerm[];
}

function encodeArgKey(term: FactTerm | undefined): string {
  if (term === undefined) return "__unary__";
  if (term.kind === "literal") {
    return typeof term.value === "string" ? term.value : String(term.value);
  }
  if (term.kind === "nodeId") return term.nodeId;
  return `?${term.name}`;
}

function needsExtras(args: readonly FactTerm[]): boolean {
  if (args.length === 0 || args.length > 2) return true;
  const first = args[0];
  if (first === undefined || first.kind !== "literal" || typeof first.value !== "string") {
    return true;
  }
  if (args.length === 2) {
    const second = args[1];
    if (second === undefined || second.kind !== "literal" || typeof second.value !== "string") {
      return true;
    }
  }
  return false;
}

/** Encodes a contract `KnowledgeFact` into a lossless `FxkmFactInput`. */
export function encodeFactForFxkm(fact: KnowledgeFact): FxkmFactInput {
  const arg0 = encodeArgKey(fact.args[0]);
  const second = fact.args[1];
  const arg1 =
    second !== undefined && second.kind === "literal" && typeof second.value === "string"
      ? second.value
      : undefined;
  const extrasJson = needsExtras(fact.args) ? JSON.stringify({ args: fact.args }) : undefined;

  return {
    predicate: fact.predicate,
    arg0,
    ...(arg1 !== undefined ? { arg1 } : {}),
    layer: fact.layer,
    evidenceGrade: fact.evidenceGrade,
    truth: fact.truth ?? "true",
    ...(extrasJson !== undefined ? { extrasJson } : {}),
    ...(fact.source !== undefined ? { source: fact.source } : {}),
    ...(fact.license !== undefined ? { license: fact.license } : {})
  };
}

/** Decodes an `FxkmFact` back into a lossless contract `KnowledgeFact`. */
export function decodeFactFromFxkm(raw: FxkmFact): KnowledgeFact {
  let args: FactTerm[] | undefined;
  if (raw.extrasJson !== undefined && raw.extrasJson.length > 0) {
    try {
      const parsed = JSON.parse(raw.extrasJson) as FactExtrasEnvelope;
      if (Array.isArray(parsed.args)) {
        args = [...parsed.args];
      }
    } catch {
      args = undefined;
    }
  }
  if (args === undefined) {
    args = [{ kind: "literal", value: raw.arg0 }];
    if (raw.arg1 !== undefined) {
      args.push({ kind: "literal", value: raw.arg1 });
    }
  }

  return {
    id: raw.id,
    predicate: raw.predicate,
    args,
    layer: raw.layer,
    evidenceGrade: raw.evidenceGrade,
    ...(raw.truth !== "true" ? { truth: raw.truth } : {})
  };
}

/** Encodes a contract `ConceptLexiconEntry` into an `FxkmLexiconInput`. */
export function encodeLexiconForFxkm(entry: ConceptLexiconEntry): FxkmLexiconInput {
  return {
    concept: entry.concept,
    surfaceForms: [...entry.surfaceForms],
    polarity: entry.polarity,
    ...(entry.partOfSpeech !== undefined ? { partOfSpeech: entry.partOfSpeech } : {}),
    layer: entry.layer,
    evidenceGrade: entry.evidenceGrade,
    ...(entry.matchWeight !== undefined ? { matchWeight: entry.matchWeight } : {}),
    ...(entry.negatesConcepts !== undefined && entry.negatesConcepts.length > 0
      ? { negatesConcepts: [...entry.negatesConcepts] }
      : {}),
    ...(entry.synonyms !== undefined && entry.synonyms.length > 0
      ? { synonyms: [...entry.synonyms] }
      : {}),
    ...(entry.source !== undefined ? { source: entry.source } : {}),
    ...(entry.license !== undefined ? { license: entry.license } : {})
  };
}

/** Decodes an `FxkmLexiconEntry` back into a contract `ConceptLexiconEntry`. */
export function decodeLexiconFromFxkm(raw: FxkmLexiconEntry): ConceptLexiconEntry {
  return {
    id: raw.id,
    concept: raw.concept,
    surfaceForms: [...raw.surfaceForms],
    polarity: raw.polarity,
    ...(raw.partOfSpeech !== null ? { partOfSpeech: raw.partOfSpeech } : {}),
    layer: raw.layer,
    evidenceGrade: raw.evidenceGrade,
    matchWeight: Math.round(raw.matchWeight * 1000) / 1000,
    ...(raw.negatesConcepts.length > 0 ? { negatesConcepts: [...raw.negatesConcepts] } : {}),
    ...(raw.synonyms.length > 0 ? { synonyms: [...raw.synonyms] } : {})
  };
}

/** Encodes a contract `ConnectionRule` with role-split triggers for FXKM section `[S6]`. */
export function encodeRuleForFxkm(rule: ConnectionRule): FxkmRuleInput {
  const triggers = extractRoleSplitRuleTriggers(rule);
  return {
    ruleId: rule.id,
    name: rule.name ?? rule.id,
    kind: rule.kind,
    layer: rule.layer,
    evidenceGrade: rule.evidenceGrade,
    enabled: rule.enabled !== false,
    goalPreds: [...triggers.goalPreds],
    whenPreds: [...triggers.whenPreds],
    actions: [...triggers.actions],
    concepts: [...triggers.concepts],
    bodyJson: JSON.stringify(rule)
  };
}

/** Decodes an `FxkmRule` back into its exact contract `ConnectionRule`. */
export function decodeRuleFromFxkm(raw: FxkmRule): ConnectionRule {
  const parsed = JSON.parse(raw.bodyJson) as ConnectionRule;
  return {
    ...parsed,
    layer: raw.layer,
    evidenceGrade: raw.evidenceGrade,
    ...(raw.enabled ? {} : { enabled: false })
  };
}

/** Maps a raw FXKM search hit to `ModelDbSearchHit`. */
export function mapSearchHitFromFxkm(hit: FxkmSearchHit): ModelDbSearchHit {
  const kind: InspectorNodeKind = VALID_NODE_KINDS.has(hit.kind)
    ? (hit.kind as InspectorNodeKind)
    : "concept";
  return {
    id: hit.id,
    kind,
    label: hit.label,
    layer: hit.layer,
    evidenceGrade: hit.evidenceGrade
  };
}

/** Maps a raw FXKM graph node to `InspectorGraphNode`. */
export function mapGraphNodeFromFxkm(node: FxkmGraphNode): InspectorGraphNode {
  return {
    id: node.id,
    kind: "concept",
    label: node.label,
    layer: node.layer,
    evidenceGrade: node.evidenceGrade,
    dimensions: {
      layer: node.layer,
      evidenceGrade: node.evidenceGrade,
      importanceScore: node.importanceScore,
      relatedFactCount: node.degIn + node.degOut,
      lexiconEntryCount: node.lexCount
    }
  };
}

/** Maps a raw FXKM graph edge to a schema-valid `InspectorGraphEdge`. */
export function mapGraphEdgeFromFxkm(edge: FxkmGraphEdge): InspectorGraphEdge {
  const kind: InspectorEdgeKind = INSPECTOR_EDGE_KIND_SET.has(edge.predicate)
    ? (edge.predicate as InspectorEdgeKind)
    : "asserts";
  return {
    id: edge.id,
    sourceId: edge.source,
    targetId: edge.target,
    kind,
    label: edge.predicate,
    confidence: evidenceConfidenceScore(edge.evidenceGrade),
    layer: edge.layer
  };
}

/** Builds a schema-valid `InspectorGraphSnapshot` from raw FXKM nodes and edges. */
export function buildSnapshotFromFxkmGraph(input: {
  readonly modelDigest: string;
  readonly packIds: readonly string[];
  readonly nodes: readonly FxkmGraphNode[];
  readonly edges: readonly FxkmGraphEdge[];
}): InspectorGraphSnapshot {
  const nodes = input.nodes
    .map(mapGraphNodeFromFxkm)
    .sort((left, right) => compareCodeUnits(left.id, right.id));
  const nodeIds = new Set(nodes.map((node) => node.id));
  const edges = input.edges
    .filter((edge) => nodeIds.has(edge.source) && nodeIds.has(edge.target))
    .map(mapGraphEdgeFromFxkm)
    .sort((left, right) => compareCodeUnits(left.id, right.id));

  const countsByKind: Record<string, number> = {};
  const countsByLayer: Record<string, number> = {};
  for (const node of nodes) {
    countsByKind[node.kind] = (countsByKind[node.kind] ?? 0) + 1;
    countsByLayer[node.layer] = (countsByLayer[node.layer] ?? 0) + 1;
  }

  return {
    modelDigest: input.modelDigest,
    generatedAtMs: Date.now(),
    packIds: [...input.packIds],
    dimensions: buildInspectorDimensionDescriptors(nodes),
    nodes,
    edges,
    countsByKind,
    countsByLayer
  };
}

/** Maps an `FxkmItemDetail` plus related record IDs into a `ModelDbItemRecord`. */
export function mapItemDetailFromFxkm(
  detail: FxkmItemDetail,
  relatedFactIds: readonly string[] = [],
  lexiconEntryIds: readonly string[] = []
): ModelDbItemRecord | undefined {
  const layer = detail.layer as KnowledgeLayer;
  const grade = detail.evidenceGrade as EvidenceGrade;
  if (detail.kind === "concept") {
    const parsed = JSON.parse(detail.payloadJson) as { concept?: string };
    const concept = parsed.concept ?? detail.id.replace(/^concept:/u, "");
    return {
      kind: "concept",
      id: detail.id,
      layer,
      evidenceGrade: grade,
      concept,
      relatedFactIds: [...relatedFactIds].sort(compareCodeUnits),
      lexiconEntryIds: [...lexiconEntryIds].sort(compareCodeUnits)
    };
  }
  if (detail.kind === "fact") {
    const parsed = JSON.parse(detail.payloadJson) as {
      predicate: string;
      arg0: string;
      arg1?: string | null;
      truth?: "true" | "false" | "unknown";
      extrasJson?: string | null;
    };
    const fact = decodeFactFromFxkm({
      id: detail.id,
      semKeyHex: "",
      predicate: parsed.predicate,
      arg0: parsed.arg0,
      ...(parsed.arg1 !== null && parsed.arg1 !== undefined ? { arg1: parsed.arg1 } : {}),
      layer,
      evidenceGrade: grade,
      truth: parsed.truth ?? "true",
      hasExtra: parsed.extrasJson !== null && parsed.extrasJson !== undefined,
      ...(parsed.extrasJson !== null && parsed.extrasJson !== undefined
        ? { extrasJson: parsed.extrasJson }
        : {})
    });
    return {
      kind: "fact",
      id: detail.id,
      layer,
      fact: {
        ...fact,
        ...(detail.source !== undefined && detail.source.length > 0 ? { source: detail.source } : {}),
        ...(detail.license !== undefined && detail.license.length > 0 ? { license: detail.license } : {})
      }
    };
  }
  if (detail.kind === "lexicon") {
    const parsed = JSON.parse(detail.payloadJson) as {
      concept: string;
      surfaceForms: string[];
      polarity: "positive" | "negative" | "neutral";
      partOfSpeech?: ConceptLexiconEntry["partOfSpeech"] | null;
      matchWeight?: number;
      negatesConcepts?: string[];
      synonyms?: string[];
    };
    const entry = decodeLexiconFromFxkm({
      id: detail.id,
      concept: parsed.concept,
      surfaceForms: parsed.surfaceForms,
      polarity: parsed.polarity,
      partOfSpeech: parsed.partOfSpeech ?? null,
      layer,
      evidenceGrade: grade,
      matchWeight: parsed.matchWeight ?? 1,
      negatesConcepts: parsed.negatesConcepts ?? [],
      synonyms: parsed.synonyms ?? []
    });
    return {
      kind: "lexicon",
      id: detail.id,
      layer,
      entry: {
        ...entry,
        ...(detail.source !== undefined && detail.source.length > 0 ? { source: detail.source } : {}),
        ...(detail.license !== undefined && detail.license.length > 0 ? { license: detail.license } : {})
      }
    };
  }
  if (detail.kind === "rule") {
    const rule = JSON.parse(detail.payloadJson) as ConnectionRule;
    if (rule.kind === "fact") {
      return { kind: "fact_rule", id: detail.id, layer, rule };
    }
    if (rule.kind === "transition") {
      return { kind: "transition_rule", id: detail.id, layer, rule };
    }
    return { kind: "method_rule", id: detail.id, layer, rule };
  }
  return undefined;
}

/** Finds a rule record by either logical `rule.id` or typed ID using RAM-cached `[S6]` rules. */
export function findRuleRecordById(
  rules: readonly FxkmRule[],
  id: string
): ModelDbItemRecord | undefined {
  const match = rules.find((raw) => raw.ruleId === id || raw.id === id);
  if (match === undefined) return undefined;
  const rule = decodeRuleFromFxkm(match);
  if (rule.kind === "fact") {
    return { kind: "fact_rule", id: match.id, layer: match.layer, rule };
  }
  if (rule.kind === "transition") {
    return { kind: "transition_rule", id: match.id, layer: match.layer, rule };
  }
  return { kind: "method_rule", id: match.id, layer: match.layer, rule };
}

/** Resolves the mutable L2.5 workspace directory for a caller-supplied path. */
export function resolveWorkspaceDirPath(filePath: string): string {
  if (existsSync(filePath) && statSync(filePath).isDirectory()) {
    return filePath;
  }
  return filePath.endsWith(".fxkm") ? `${filePath}.wal-dir` : filePath;
}

/** Builds a single-file `ModelDbMeta` summary from live FXKM store statistics. */
export function buildMetaFromFxkmStats(
  filePath: string,
  stats: FxkmStoreStats,
  layer: KnowledgeLayer = "l1_global"
): ModelDbMeta {
  const baseName = path.basename(filePath, ".fxkm");
  if (layer === "l2_5_workspace") {
    return {
      filePath,
      formatVersion: 2,
      packId: baseName,
      version: "1.0.0",
      name: baseName,
      layer,
      digest: stats.l25BaseDigestHex ?? "",
      factCount: stats.l25BaseFacts + stats.l25WalFacts,
      lexiconCount: stats.l25BaseLexicon + stats.l25WalLexicon,
      ruleCount: stats.l25BaseRules + stats.l25WalRules,
      symbolCount: stats.l25BaseSyms,
      fileSizeBytes: stats.l25BaseFileBytes + stats.l25WalBytes
    };
  }
  if (layer === "l2_environment") {
    const ls = stats.l2LayerStats[0];
    return {
      filePath,
      formatVersion: ls?.formatVersion ?? 2,
      packId: baseName,
      version: "1.0.0",
      name: baseName,
      layer,
      digest: ls?.digestHex ?? stats.l2DigestHexes[0] ?? "",
      factCount: ls?.factCount ?? 0,
      lexiconCount: ls?.lexCount ?? 0,
      ruleCount: ls?.ruleCount ?? 0,
      symbolCount: ls?.symCount ?? 0,
      fileSizeBytes: ls?.fileBytes ?? 0
    };
  }
  return {
    filePath,
    formatVersion: stats.l1FormatVersion || 2,
    packId: baseName,
    version: "1.0.0",
    name: baseName,
    layer,
    digest: stats.l1DigestHex,
    factCount: stats.l1Facts,
    lexiconCount: stats.l1Lexicon,
    ruleCount: stats.l1Rules,
    symbolCount: stats.l1Syms,
    fileSizeBytes: stats.l1FileBytes
  };
}

/** Aggregates `LayeredModelStats` across all mounted layers of an FXKM store. */
export function buildLayeredStatsFromFxkm(input: {
  readonly globalPath: string;
  readonly envPaths: readonly string[];
  readonly workspacePath?: string;
  readonly stats: FxkmStoreStats;
}): LayeredModelStats {
  const layers: ModelDbMeta[] = [];
  if (input.workspacePath !== undefined) {
    const wsName = path.basename(input.workspacePath, ".fxkm");
    // `layered-db.ts` appends an immutable L2.5 `.fxkm` file after `envPaths` in `l2Paths`.
    const wsAsL2 =
      input.stats.l2LayerStats.length > input.envPaths.length
        ? input.stats.l2LayerStats[input.envPaths.length]
        : undefined;
    if (wsAsL2 !== undefined) {
      layers.push({
        filePath: input.workspacePath,
        formatVersion: wsAsL2.formatVersion,
        packId: wsName,
        version: "1.0.0",
        name: wsName,
        layer: "l2_5_workspace",
        digest: wsAsL2.digestHex,
        factCount: wsAsL2.factCount + input.stats.l25BaseFacts + input.stats.l25WalFacts,
        lexiconCount: wsAsL2.lexCount + input.stats.l25BaseLexicon + input.stats.l25WalLexicon,
        ruleCount: wsAsL2.ruleCount + input.stats.l25BaseRules + input.stats.l25WalRules,
        symbolCount: wsAsL2.symCount + input.stats.l25BaseSyms,
        fileSizeBytes: wsAsL2.fileBytes + input.stats.l25BaseFileBytes + input.stats.l25WalBytes
      });
    } else {
      layers.push(buildMetaFromFxkmStats(input.workspacePath, input.stats, "l2_5_workspace"));
    }
  }
  for (let i = input.envPaths.length - 1; i >= 0; i -= 1) {
    const envPath = input.envPaths[i];
    if (envPath === undefined) continue;
    const ls = input.stats.l2LayerStats[i];
    const digest = ls?.digestHex ?? input.stats.l2DigestHexes[i] ?? "";
    const baseName = path.basename(envPath, ".fxkm");
    layers.push({
      filePath: envPath,
      formatVersion: ls?.formatVersion ?? 2,
      packId: baseName,
      version: "1.0.0",
      name: baseName,
      layer: "l2_environment",
      digest,
      factCount: ls?.factCount ?? 0,
      lexiconCount: ls?.lexCount ?? 0,
      ruleCount: ls?.ruleCount ?? 0,
      symbolCount: ls?.symCount ?? 0,
      fileSizeBytes: ls?.fileBytes ?? 0
    });
  }
  layers.push(buildMetaFromFxkmStats(input.globalPath, input.stats, "l1_global"));

  const l2Facts = input.stats.l2LayerStats.reduce((sum, entry) => sum + entry.factCount, 0);
  const l2Lexicon = input.stats.l2LayerStats.reduce((sum, entry) => sum + entry.lexCount, 0);
  const l2Rules = input.stats.l2LayerStats.reduce((sum, entry) => sum + entry.ruleCount, 0);
  const l2Syms = input.stats.l2LayerStats.reduce((sum, entry) => sum + entry.symCount, 0);

  const totalFacts =
    input.stats.l1Facts + l2Facts + input.stats.l25BaseFacts + input.stats.l25WalFacts;
  const totalLexicon =
    input.stats.l1Lexicon + l2Lexicon + input.stats.l25BaseLexicon + input.stats.l25WalLexicon;
  const totalRules =
    input.stats.l1Rules + l2Rules + input.stats.l25BaseRules + input.stats.l25WalRules;
  const totalSymbols = input.stats.l1Syms + l2Syms + input.stats.l25BaseSyms;
  const packIds = layers.map((entry) => entry.packId);
  const combinedDigest = layers.map((entry) => `${entry.packId}:${entry.digest}`).join("|");

  return {
    layers,
    totalFacts,
    totalLexicon,
    totalRules,
    totalSymbols,
    totalFileSizeBytes: input.stats.totalFileBytes,
    packIds,
    combinedDigest,
    workspaceEpoch: input.stats.workspaceEpoch
  };
}
