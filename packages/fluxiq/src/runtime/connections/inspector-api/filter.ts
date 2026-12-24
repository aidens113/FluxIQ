import type {
  InspectorDimensionDescriptor,
  InspectorGraphEdge,
  InspectorGraphNode,
  InspectorGraphSnapshot
} from "@fluxiq/contracts/connections";
import type { InspectorGraphFilter, NumericDimensionRange } from "./types.ts";

function matchesSearchTerm(node: InspectorGraphNode, needle: string): boolean {
  if (node.id.toLowerCase().includes(needle)) return true;
  if (node.label.toLowerCase().includes(needle)) return true;
  if (node.kind.toLowerCase().includes(needle)) return true;
  if (node.layer.toLowerCase().includes(needle)) return true;
  if (node.evidenceGrade.toLowerCase().includes(needle)) return true;
  if (node.tags !== undefined) {
    for (const tag of node.tags) {
      if (tag.toLowerCase().includes(needle)) return true;
    }
  }
  for (const value of Object.values(node.dimensions)) {
    if (typeof value === "string" && value.toLowerCase().includes(needle)) {
      return true;
    }
  }
  return false;
}

function matchesDimensionRanges(
  node: InspectorGraphNode,
  ranges: Readonly<Record<string, NumericDimensionRange>>
): boolean {
  for (const [key, range] of Object.entries(ranges)) {
    if (range.min === undefined && range.max === undefined) continue;
    const rawValue = node.dimensions[key];
    if (typeof rawValue !== "number" || !Number.isFinite(rawValue)) {
      return false;
    }
    if (range.min !== undefined && rawValue < range.min) return false;
    if (range.max !== undefined && rawValue > range.max) return false;
  }
  return true;
}

function computeNumericBounds(
  nodes: readonly InspectorGraphNode[],
  key: string
): { readonly min?: number; readonly max?: number } {
  let min: number | undefined;
  let max: number | undefined;
  for (const node of nodes) {
    const value = node.dimensions[key];
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    if (min === undefined || value < min) min = value;
    if (max === undefined || value > max) max = value;
  }
  return {
    ...(min !== undefined ? { min } : {}),
    ...(max !== undefined ? { max } : {})
  };
}

/**
 * Enriches a projected `InspectorGraphSnapshot` with graph-derived `degree` and `stratum`
 * dimension descriptors so every node can be projected or filtered along topology and stratum.
 */
export function enrichInspectorGraphSnapshot(
  snapshot: InspectorGraphSnapshot
): InspectorGraphSnapshot {
  const degreeById = new Map<string, number>();
  for (const edge of snapshot.edges) {
    degreeById.set(edge.sourceId, (degreeById.get(edge.sourceId) ?? 0) + 1);
    degreeById.set(edge.targetId, (degreeById.get(edge.targetId) ?? 0) + 1);
  }

  const enrichedNodes: InspectorGraphNode[] = snapshot.nodes.map((node) => ({
    ...node,
    dimensions: {
      ...node.dimensions,
      degree: degreeById.get(node.id) ?? 0
    }
  }));

  const existingKeys = new Set(snapshot.dimensions.map((descriptor) => descriptor.key));
  const extraDescriptors: InspectorDimensionDescriptor[] = [];

  if (!existingKeys.has("stratum")) {
    const stratumBounds = computeNumericBounds(enrichedNodes, "stratum");
    extraDescriptors.push({
      key: "stratum",
      label: "Stratum",
      description: "Stratified evaluation tier for acyclic fact rules.",
      valueType: "numeric",
      ...stratumBounds,
      filterable: true,
      sortable: true
    });
  }

  if (!existingKeys.has("degree")) {
    const degreeBounds = computeNumericBounds(enrichedNodes, "degree");
    extraDescriptors.push({
      key: "degree",
      label: "Connection Degree",
      description: "Total incoming and outgoing symbolic connections attached to this item.",
      valueType: "numeric",
      ...degreeBounds,
      filterable: true,
      sortable: true
    });
  }

  return {
    ...snapshot,
    dimensions: [...snapshot.dimensions, ...extraDescriptors],
    nodes: enrichedNodes
  };
}

/**
 * Applies layer, kind, evidence grade, edge kind, text search, and numeric dimension range
 * filters to an `InspectorGraphSnapshot`, pruning dangling edges and updating summary counts.
 */
export function filterInspectorGraphSnapshot(
  snapshot: InspectorGraphSnapshot,
  filter?: InspectorGraphFilter
): InspectorGraphSnapshot {
  if (filter === undefined) return snapshot;

  const layerSet = filter.layers !== undefined && filter.layers.length > 0 ? new Set(filter.layers) : undefined;
  const kindSet = filter.kinds !== undefined && filter.kinds.length > 0 ? new Set(filter.kinds) : undefined;
  const gradeSet = filter.grades !== undefined && filter.grades.length > 0 ? new Set(filter.grades) : undefined;
  const edgeKindSet =
    filter.edgeKinds !== undefined && filter.edgeKinds.length > 0 ? new Set(filter.edgeKinds) : undefined;
  const searchNeedle = filter.search !== undefined ? filter.search.trim().toLowerCase() : "";
  const dimensionRanges = filter.dimensionRanges;

  const filteredNodes = snapshot.nodes.filter((node) => {
    if (layerSet !== undefined && !layerSet.has(node.layer)) return false;
    if (kindSet !== undefined && !kindSet.has(node.kind)) return false;
    if (gradeSet !== undefined && !gradeSet.has(node.evidenceGrade)) return false;
    if (searchNeedle.length > 0 && !matchesSearchTerm(node, searchNeedle)) return false;
    if (dimensionRanges !== undefined && !matchesDimensionRanges(node, dimensionRanges)) return false;
    return true;
  });

  const keptIds = new Set(filteredNodes.map((node) => node.id));
  const filteredEdges: InspectorGraphEdge[] = snapshot.edges.filter((edge) => {
    if (!keptIds.has(edge.sourceId) || !keptIds.has(edge.targetId)) return false;
    if (edgeKindSet !== undefined && !edgeKindSet.has(edge.kind)) return false;
    return true;
  });

  const countsByKind: Record<string, number> = {};
  const countsByLayer: Record<string, number> = {};
  for (const node of filteredNodes) {
    countsByKind[node.kind] = (countsByKind[node.kind] ?? 0) + 1;
    countsByLayer[node.layer] = (countsByLayer[node.layer] ?? 0) + 1;
  }

  const updatedDimensions: InspectorDimensionDescriptor[] = snapshot.dimensions.map((descriptor) => {
    if (descriptor.valueType !== "numeric" && descriptor.valueType !== "timestamp_ms") {
      return descriptor;
    }
    const bounds = computeNumericBounds(filteredNodes, descriptor.key);
    const next: InspectorDimensionDescriptor = {
      key: descriptor.key,
      label: descriptor.label,
      valueType: descriptor.valueType,
      ...(descriptor.description !== undefined ? { description: descriptor.description } : {}),
      ...(descriptor.categories !== undefined ? { categories: descriptor.categories } : {}),
      ...(bounds.min !== undefined ? { min: bounds.min } : {}),
      ...(bounds.max !== undefined ? { max: bounds.max } : {}),
      ...(descriptor.unit !== undefined ? { unit: descriptor.unit } : {}),
      ...(descriptor.filterable !== undefined ? { filterable: descriptor.filterable } : {}),
      ...(descriptor.sortable !== undefined ? { sortable: descriptor.sortable } : {})
    };
    return next;
  });

  return {
    modelDigest: snapshot.modelDigest,
    generatedAtMs: snapshot.generatedAtMs,
    packIds: snapshot.packIds,
    dimensions: updatedDimensions,
    nodes: filteredNodes,
    edges: filteredEdges,
    countsByKind,
    countsByLayer
  };
}
