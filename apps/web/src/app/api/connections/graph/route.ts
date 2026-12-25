import { NextResponse } from "next/server";
import {
  EVIDENCE_GRADES,
  INSPECTOR_EDGE_KINDS,
  INSPECTOR_NODE_KINDS,
  KNOWLEDGE_LAYERS,
  createDefaultConnectionsInspectorService,
  filterInspectorGraphSnapshot,
  openConnectionsModelDbSource,
  type EvidenceGrade,
  type InspectorEdgeKind,
  type InspectorGraphFilter,
  type InspectorNodeKind,
  type KnowledgeLayer,
  type NumericDimensionRange
} from "fluxiq/connections/inspector";

export const dynamic = "force-dynamic";

const DEFAULT_LANDMARK_MAX_NODES = 320;
const MIN_LANDMARK_MAX_NODES = 1;
const MAX_LANDMARK_MAX_NODES = 1000;

const ALLOWED_LAYERS = new Set<string>(KNOWLEDGE_LAYERS);
const ALLOWED_KINDS = new Set<string>(INSPECTOR_NODE_KINDS);
const ALLOWED_GRADES = new Set<string>(EVIDENCE_GRADES);
const ALLOWED_EDGE_KINDS = new Set<string>(INSPECTOR_EDGE_KINDS);

function parseEnumParams<T extends string>(
  searchParams: URLSearchParams,
  key: string,
  allowed: ReadonlySet<string>
): T[] {
  const values: T[] = [];
  for (const raw of searchParams.getAll(key)) {
    for (const part of raw.split(",")) {
      const trimmed = part.trim();
      if (trimmed.length > 0 && allowed.has(trimmed)) {
        values.push(trimmed as T);
      }
    }
  }
  return values;
}

function parseDimensionRanges(
  searchParams: URLSearchParams
): Record<string, NumericDimensionRange> {
  const ranges: Record<string, { min?: number; max?: number }> = {};
  for (const [key, rawValue] of searchParams.entries()) {
    const match = /^(min|max)_(.+)$/.exec(key);
    if (match === null) continue;
    const boundKind = match[1];
    const dimKey = match[2]?.trim() ?? "";
    if (dimKey.length === 0) continue;
    const parsed = Number(rawValue);
    if (!Number.isFinite(parsed)) continue;
    const current = ranges[dimKey] ?? {};
    if (boundKind === "min") current.min = parsed;
    else current.max = parsed;
    ranges[dimKey] = current;
  }
  return ranges;
}

function parseMaxNodes(searchParams: URLSearchParams): number {
  const raw = searchParams.get("maxNodes");
  if (raw === null || raw.trim().length === 0) return DEFAULT_LANDMARK_MAX_NODES;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return DEFAULT_LANDMARK_MAX_NODES;
  return Math.max(MIN_LANDMARK_MAX_NODES, Math.min(MAX_LANDMARK_MAX_NODES, parsed));
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const layers = parseEnumParams<KnowledgeLayer>(searchParams, "layer", ALLOWED_LAYERS);
  const kinds = parseEnumParams<InspectorNodeKind>(searchParams, "kind", ALLOWED_KINDS);
  const grades = parseEnumParams<EvidenceGrade>(searchParams, "grade", ALLOWED_GRADES);
  const edgeKinds = parseEnumParams<InspectorEdgeKind>(searchParams, "edgeKind", ALLOWED_EDGE_KINDS);
  const search = searchParams.get("search")?.trim() ?? "";
  const dimensionRanges = parseDimensionRanges(searchParams);
  const sourceParam = searchParams.get("source")?.trim() ?? "";

  const filter: InspectorGraphFilter = {
    ...(layers.length > 0 ? { layers } : {}),
    ...(kinds.length > 0 ? { kinds } : {}),
    ...(grades.length > 0 ? { grades } : {}),
    ...(edgeKinds.length > 0 ? { edgeKinds } : {}),
    ...(search.length > 0 ? { search } : {}),
    ...(Object.keys(dimensionRanges).length > 0 ? { dimensionRanges } : {})
  };

  if (sourceParam !== "memory") {
    const modelDb = await openConnectionsModelDbSource();
    if (modelDb !== undefined) {
      const maxNodes = parseMaxNodes(searchParams);
      const [snapshot, stats] = await Promise.all([
        modelDb.getLandmarks(maxNodes),
        modelDb.getStats()
      ]);
      const filtered = filterInspectorGraphSnapshot(snapshot, filter);
      return NextResponse.json({
        ...filtered,
        stats: {
          totalFacts: stats.totalFacts,
          totalLexicon: stats.totalLexicon,
          totalRules: stats.totalRules,
          totalSymbols: stats.totalSymbols,
          totalFileSizeBytes: stats.totalFileSizeBytes,
          ...(stats.workspaceEpoch !== undefined ? { workspaceEpoch: stats.workspaceEpoch } : {})
        }
      });
    }
  }

  const service = createDefaultConnectionsInspectorService();
  const snapshot = service.getGraphSnapshot(filter);
  return NextResponse.json(snapshot);
}
