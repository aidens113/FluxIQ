// Serves the Connections Inspector from a binary-indexed SQLite model database when one has
// been built (`tools/knowledge-trainer/build-global-db-cli.ts`). A full-scale model holds
// ~100,000 facts, far too many to ship to a browser at once, so the viewer starts from a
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
import type { InspectorGraphSnapshot, InspectorItemPayload } from "@fluxiq/contracts/connections";
import type { InspectorItemDetailResponse } from "./types.ts";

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
 * of `cwd` containing `.fluxiq/models/global-model.sqlite` (handles workspace apps such
 * as `apps/web` whose `process.cwd()` is a subdirectory of the repository root).
 */
export function resolveGlobalModelDbPath(env: NodeJS.ProcessEnv = process.env, cwd: string = process.cwd()): string {
  const explicit = env[GLOBAL_MODEL_DB_ENV]?.trim();
  if (explicit !== undefined && explicit.length > 0) return path.resolve(explicit);
  const root = env.FLUXIQ_ROOT?.trim() || env.FLUXIQ_HOST_ROOT?.trim() || env.FLUXIQ_IMPORTER_ROOT?.trim();
  if (root !== undefined && root.length > 0) {
    return path.resolve(root, ".fluxiq", "models", "global-model.sqlite");
  }
  let dir = path.resolve(cwd);
  for (;;) {
    const candidate = path.join(dir, ".fluxiq", "models", "global-model.sqlite");
    if (existsSync(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return path.resolve(cwd, ".fluxiq", "models", "global-model.sqlite");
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

async function itemDetailFrom(db: LayeredModelDatabase, itemId: string, maxNodes: number): Promise<InspectorItemDetailResponse | undefined> {
  const record = await db.getItemById(itemId);
  if (record === undefined) return undefined;
  const neighborhood = await db.getNeighborhoodSubgraph({ focusId: itemId, depth: 1, maxNodes });
  const nodeId = focusNodeId(record);
  const node = neighborhood.nodes.find((candidate) => candidate.id === nodeId);
  if (node === undefined) return undefined;
  const provenance = "rule" in record ? record.rule.provenance : undefined;
  return {
    detail: {
      node,
      payload: payloadOf(record),
      ...(provenance !== undefined ? { provenance } : {}),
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
