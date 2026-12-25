// Serves the Connections Inspector from a zero-copy `.fxkm` model database when one has
// been built (`tools/knowledge-trainer/build-global-db-cli.ts`). A full-scale model holds
// ~100,000+ facts, far too many to ship to a browser at once, so the viewer starts from a
// landmark slice and asks for neighborhoods, search hits and item pages on demand.

import { existsSync } from "node:fs";
import { access } from "node:fs/promises";
import path from "node:path";
import {
  openLayeredModelDatabase,
  type LayeredModelDatabase,
  type LayeredModelStats,
  type ModelDbItemRecord,
  type ModelDbSearchResult
} from "../../../framework/persistence/automation/connections/model-db/index.ts";
import {
  INSPECTOR_EDGE_KINDS,
  evidenceConfidenceScore,
  type FactTerm,
  type InspectorEdgeKind,
  type InspectorGraphEdge,
  type InspectorGraphNode,
  type InspectorGraphSnapshot,
  type InspectorItemPayload
} from "@fluxiq/contracts/connections";
import type { InspectorItemDetailResponse } from "./types.ts";

const INSPECTOR_EDGE_KIND_SET: ReadonlySet<string> = new Set<string>(INSPECTOR_EDGE_KINDS);

/** Environment variable naming the Global Model database file explicitly. */
export const GLOBAL_MODEL_DB_ENV = "FLUXIQ_GLOBAL_MODEL_DB";

/** Read-only view of the mounted model database the inspector routes use. */
export type ConnectionsModelDbSource = {
  readonly filePath: string;
  readonly getStats: () => Promise<LayeredModelStats>;
  readonly getLandmarks: (maxNodes: number) => Promise<InspectorGraphSnapshot>;
  readonly getNeighborhood: (focusId: string, depth: 1 | 2, maxNodes: number) => Promise<InspectorGraphSnapshot>;
  readonly search: (text: string, limit: number) => Promise<ModelDbSearchResult>;
  readonly getItemDetail: (itemId: string, maxNodes: number) => Promise<InspectorItemDetailResponse | undefined>;
};

/**
 * Where the Global Model database lives: `FLUXIQ_GLOBAL_MODEL_DB` when set, else under
 * `FLUXIQ_ROOT` / `FLUXIQ_HOST_ROOT` / `FLUXIQ_IMPORTER_ROOT`, else the nearest ancestor
 * of `cwd` containing `.fluxiq/models/global-model.fxkm` (handles workspace apps such
 * as `apps/web` whose `process.cwd()` is a subdirectory of the repository root).
 */
export function resolveGlobalModelDbPath(env: NodeJS.ProcessEnv = process.env, cwd: string = process.cwd()): string {
  const explicit = env[GLOBAL_MODEL_DB_ENV]?.trim();
  if (explicit !== undefined && explicit.length > 0) return path.resolve(explicit);
  const root = env.FLUXIQ_ROOT?.trim() || env.FLUXIQ_HOST_ROOT?.trim() || env.FLUXIQ_IMPORTER_ROOT?.trim();
  if (root !== undefined && root.length > 0) {
    return path.resolve(root, ".fluxiq", "models", "global-model.fxkm");
  }
  let dir = path.resolve(cwd);
  for (;;) {
    const candidate = path.join(dir, ".fluxiq", "models", "global-model.fxkm");
    if (existsSync(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return path.resolve(cwd, ".fluxiq", "models", "global-model.fxkm");
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException | null)?.code === "ENOENT") return false;
    throw error;
  }
}

function payloadOf(record: ModelDbItemRecord): InspectorItemPayload {
  switch (record.kind) {
    case "fact":
      return { kind: "fact", fact: record.fact };
    case "lexicon":
      return { kind: "lexicon", entry: record.entry };
    case "concept":
      return { kind: "concept", concept: record.concept, relatedFactIds: [...record.relatedFactIds], lexiconEntryIds: [...record.lexiconEntryIds] };
    case "fact_rule":
      return { kind: "fact_rule", rule: record.rule };
    case "transition_rule":
      return { kind: "transition_rule", rule: record.rule };
    case "method_rule":
      return { kind: "method_rule", rule: record.rule };
  }
}

function focusNodeId(record: ModelDbItemRecord): string {
  return record.kind === "concept" ? `concept:${record.concept}` : record.id;
}

function formatShortTerm(term: FactTerm): string {
  if (term.kind === "literal") return typeof term.value === "string" ? term.value : String(term.value);
  if (term.kind === "nodeId") return `#${term.nodeId}`;
  return `?${term.name}`;
}

function toEdgeKind(predicate: string, fallback: InspectorEdgeKind): InspectorEdgeKind {
  return INSPECTOR_EDGE_KIND_SET.has(predicate) ? (predicate as InspectorEdgeKind) : fallback;
}

async function resolveConceptNode(db: LayeredModelDatabase, concept: string): Promise<InspectorGraphNode | undefined> {
  const nodeId = `concept:${concept}`;
  const hood = await db.getNeighborhoodSubgraph({ focusId: nodeId, depth: 1, maxNodes: 1 });
  return hood.nodes.find((candidate) => candidate.id === nodeId);
}

async function buildTypedRecordDetail(
  db: LayeredModelDatabase,
  record: Exclude<ModelDbItemRecord, { readonly kind: "concept" }>
): Promise<InspectorItemDetailResponse> {
  const relatedById = new Map<string, InspectorGraphNode>();
  const incomingEdges: InspectorGraphEdge[] = [];
  const outgoingEdges: InspectorGraphEdge[] = [];
  let node: InspectorGraphNode;
  let provenance: InspectorItemDetailResponse["detail"]["provenance"];

  if (record.kind === "fact") {
    const { fact } = record;
    const confidence = evidenceConfidenceScore(fact.evidenceGrade);
    node = {
      id: record.id,
      kind: "fact",
      label: `${fact.predicate}(${fact.args.map(formatShortTerm).join(", ")})`,
      layer: fact.layer,
      evidenceGrade: fact.evidenceGrade,
      dimensions: {
        layer: fact.layer,
        evidenceGrade: fact.evidenceGrade,
        truth: fact.truth ?? "true",
        ...(fact.source !== undefined ? { source: fact.source } : {}),
        ...(fact.license !== undefined ? { license: fact.license } : {})
      },
      tags: [fact.predicate]
    };

    const edgeKind = toEdgeKind(fact.predicate, "asserts");
    const arg0 = fact.args[0];
    const arg1 = fact.args[1];
    if (arg0?.kind === "literal" && typeof arg0.value === "string" && arg0.value.length > 0) {
      const targetNode = await resolveConceptNode(db, arg0.value);
      const targetId = `concept:${arg0.value}`;
      if (targetNode !== undefined) relatedById.set(targetId, targetNode);
      incomingEdges.push({
        id: `${record.id}:in:0`,
        sourceId: targetId,
        targetId: record.id,
        kind: edgeKind,
        label: fact.predicate,
        confidence,
        layer: fact.layer
      });
    }
    if (arg1?.kind === "literal" && typeof arg1.value === "string" && arg1.value.length > 0) {
      const targetNode = await resolveConceptNode(db, arg1.value);
      const targetId = `concept:${arg1.value}`;
      if (targetNode !== undefined) relatedById.set(targetId, targetNode);
      outgoingEdges.push({
        id: `${record.id}:out:1`,
        sourceId: record.id,
        targetId,
        kind: edgeKind,
        label: fact.predicate,
        confidence,
        layer: fact.layer
      });
    }
  } else if (record.kind === "lexicon") {
    const { entry } = record;
    const confidence = evidenceConfidenceScore(entry.evidenceGrade);
    node = {
      id: record.id,
      kind: "lexicon",
      label: entry.surfaceForms[0] ?? entry.concept,
      layer: entry.layer,
      evidenceGrade: entry.evidenceGrade,
      dimensions: {
        layer: entry.layer,
        evidenceGrade: entry.evidenceGrade,
        polarity: entry.polarity,
        ...(entry.partOfSpeech !== undefined ? { partOfSpeech: entry.partOfSpeech } : {}),
        ...(entry.matchWeight !== undefined ? { matchWeight: entry.matchWeight } : {}),
        ...(entry.source !== undefined ? { source: entry.source } : {}),
        ...(entry.license !== undefined ? { license: entry.license } : {})
      },
      tags: [entry.polarity]
    };

    const conceptNode = await resolveConceptNode(db, entry.concept);
    const conceptId = `concept:${entry.concept}`;
    if (conceptNode !== undefined) relatedById.set(conceptId, conceptNode);
    outgoingEdges.push({
      id: `${record.id}:grounds:${entry.concept}`,
      sourceId: record.id,
      targetId: conceptId,
      kind: "grounds_concept",
      label: "grounds_concept",
      confidence,
      layer: entry.layer
    });

    for (const negated of entry.negatesConcepts ?? []) {
      const negId = `concept:${negated}`;
      const negNode = await resolveConceptNode(db, negated);
      if (negNode !== undefined) relatedById.set(negId, negNode);
      outgoingEdges.push({
        id: `${record.id}:negates:${negated}`,
        sourceId: record.id,
        targetId: negId,
        kind: "negates",
        label: "negates",
        confidence,
        layer: entry.layer
      });
    }
  } else {
    const { rule } = record;
    provenance = rule.provenance;
    node = {
      id: record.id,
      kind: record.kind,
      label: rule.name ?? rule.id,
      layer: rule.layer,
      evidenceGrade: rule.evidenceGrade,
      dimensions: {
        layer: rule.layer,
        evidenceGrade: rule.evidenceGrade,
        supportCount: rule.provenance.supportCount,
        distinctContextCount: rule.provenance.distinctContextCount,
        specificity: rule.provenance.specificity,
        logicalCounterexampleCount: rule.provenance.logicalCounterexampleCount,
        ...(rule.kind === "fact" ? { stratum: rule.stratum } : {}),
        ...(rule.provenance.source !== undefined ? { source: rule.provenance.source } : {})
      },
      ...(rule.kind === "transition" ? { tags: [rule.safety] } : {})
    };
  }

  return {
    detail: {
      node,
      payload: payloadOf(record),
      ...(provenance !== undefined ? { provenance } : {}),
      incomingEdges,
      outgoingEdges
    },
    proofOccurrences: [],
    relatedNodes: [...relatedById.values()],
    // The database is written only after the Static Knowledge Verifier passes at build time.
    verificationStatus: { ok: true, itemIssues: [], totalModelIssues: 0 }
  };
}

async function itemDetailFrom(db: LayeredModelDatabase, itemId: string, maxNodes: number): Promise<InspectorItemDetailResponse | undefined> {
  const record = await db.getItemById(itemId);
  if (record === undefined) return undefined;
  // Typed record IDs (`l1:f:<seq>`, `l1:l:<seq>`, `l1:r:<seq>`) are not concept symbols in
  // FXKM's neighborhood graph; synthesize their detail node and concept links directly.
  if (record.kind !== "concept") {
    return buildTypedRecordDetail(db, record);
  }
  const neighborhood = await db.getNeighborhoodSubgraph({ focusId: itemId, depth: 1, maxNodes });
  const nodeId = focusNodeId(record);
  const node = neighborhood.nodes.find((candidate) => candidate.id === nodeId);
  if (node === undefined) return undefined;
  return {
    detail: {
      node,
      payload: payloadOf(record),
      incomingEdges: neighborhood.edges.filter((edge) => edge.targetId === nodeId),
      outgoingEdges: neighborhood.edges.filter((edge) => edge.sourceId === nodeId)
    },
    proofOccurrences: [],
    relatedNodes: neighborhood.nodes.filter((candidate) => candidate.id !== nodeId),
    // The database is written only after the Static Knowledge Verifier passes at build time.
    verificationStatus: { ok: true, itemIssues: [], totalModelIssues: 0 }
  };
}

let cached: { readonly filePath: string; readonly source: Promise<ConnectionsModelDbSource | undefined> } | undefined;

/**
 * Opens the Global Model database read-only, once per process and path. Answers `undefined`
 * when no database has been built, so the inspector falls back to the bundled in-memory model.
 */
export function openConnectionsModelDbSource(filePath: string = resolveGlobalModelDbPath()): Promise<ConnectionsModelDbSource | undefined> {
  if (cached !== undefined && cached.filePath === filePath) return cached.source;
  const source = (async (): Promise<ConnectionsModelDbSource | undefined> => {
    if (!(await fileExists(filePath))) return undefined;
    const db = await openLayeredModelDatabase({ globalPath: filePath });
    return {
      filePath,
      getStats: () => db.getStats(),
      getLandmarks: (maxNodes) => db.getLandmarkSubgraph({ maxNodes }),
      getNeighborhood: (focusId, depth, maxNodes) => db.getNeighborhoodSubgraph({ focusId, depth, maxNodes }),
      search: (text, limit) => db.searchItems({ text, limit }),
      getItemDetail: (itemId, maxNodes) => itemDetailFrom(db, itemId, maxNodes)
    };
  })();
  cached = { filePath, source };
  // A failed open must not be remembered: the next request tries again once the file is fixed.
  source.catch(() => {
    /* best-effort: the caller still receives the rejection; this only forgets it */
    if (cached?.source === source) cached = undefined;
  });
  return source;
}
