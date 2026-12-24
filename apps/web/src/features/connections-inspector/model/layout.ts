import type {
  InspectorGraphEdge,
  InspectorGraphNode,
  InspectorGraphSnapshot
} from "fluxiq/connections/inspector";
import {
  BUILTIN_DIMENSION_OPTIONS,
  LAYER_ORDER,
  NODE_KIND_ORDER,
  buildAvailableDimensions,
  buildColorLegend,
  computeNumericRange,
  formatDimensionValueLabel,
  normalizeDimensionValue,
  readRawDimensionValue,
  resolveDimensionCategories,
  resolveNodeColor,
  type NumericExtent
} from "./dimensions";
import type {
  AxisTick,
  CanvasLayoutResult,
  DimensionOption,
  GraphFilterState,
  ProjectedEdgeSegment,
  ProjectedNodePoint,
  ProjectionConfig
} from "./types";

export const DEFAULT_PROJECTION_CONFIG: ProjectionConfig = {
  xDimension: "layer",
  yDimension: "degree",
  colorDimension: "kind",
  sizeDimension: "supportCount"
};

export const INITIAL_FILTER_STATE: GraphFilterState = {
  search: "",
  layers: [],
  kinds: [],
  grades: [],
  edgeKinds: [],
  minSupportCount: "",
  maxCounterexamples: ""
};

const CANVAS_PADDING_LEFT = 92;
const CANVAS_PADDING_RIGHT = 44;
const CANVAS_PADDING_TOP = 38;
const CANVAS_PADDING_BOTTOM = 62;
const BASE_NODE_RADIUS = 5.5;
const RADIUS_SCALE_SPAN = 9;
const SPRING_DAMPING_SCHEDULE = [0.12, 0.1, 0.08, 0.06, 0.05, 0.04] as const;

function deterministicHashFraction(input: string): number {
  let hash = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) % 10_000) / 10_000;
}

function findDimensionOption(
  options: readonly DimensionOption[],
  key: string
): DimensionOption {
  return (
    options.find((option) => option.key === key) ??
    BUILTIN_DIMENSION_OPTIONS[0]!
  );
}

function nodeRadiusFor(
  node: InspectorGraphNode,
  sizeOption: DimensionOption,
  categories: readonly string[],
  numericRange: NumericExtent
): number {
  const normalized = normalizeDimensionValue(node, sizeOption, categories, numericRange);
  return Math.round((BASE_NODE_RADIUS + normalized * RADIUS_SCALE_SPAN) * 10) / 10;
}

function buildEdgeSegments(
  edges: readonly InspectorGraphEdge[],
  positionsById: ReadonlyMap<string, { readonly x: number; readonly y: number }>
): ProjectedEdgeSegment[] {
  const segments: ProjectedEdgeSegment[] = [];
  for (const edge of edges) {
    const source = positionsById.get(edge.sourceId);
    const target = positionsById.get(edge.targetId);
    if (source === undefined || target === undefined) continue;
    segments.push({
      edge,
      x1: source.x,
      y1: source.y,
      x2: target.x,
      y2: target.y
    });
  }
  return segments;
}

/**
 * Computes a deterministic layered-radial network layout with gentle spring relaxation
 * so concepts, facts, lexicon entries, and rule layers separate cleanly in the Web Graph view.
 */
export function computeWebGraphLayout(
  snapshot: InspectorGraphSnapshot,
  config: ProjectionConfig,
  width: number,
  height: number
): CanvasLayoutResult {
  const options = buildAvailableDimensions(snapshot.dimensions);
  const colorOption = findDimensionOption(options, config.colorDimension);
  const sizeOption = findDimensionOption(options, config.sizeDimension);
  const colorCategories = resolveDimensionCategories(snapshot.nodes, colorOption);
  const colorRange = computeNumericRange(snapshot.nodes, colorOption.key);
  const sizeCategories = resolveDimensionCategories(snapshot.nodes, sizeOption);
  const sizeRange = computeNumericRange(snapshot.nodes, sizeOption.key);

  const centerX = width / 2;
  const centerY = height / 2;
  const maxRingRadius = Math.max(90, Math.min(width, height) * 0.41);

  const groupedByKind = new Map<string, InspectorGraphNode[]>();
  for (const kind of NODE_KIND_ORDER) groupedByKind.set(kind, []);
  for (const node of snapshot.nodes) {
    const list = groupedByKind.get(node.kind);
    if (list !== undefined) list.push(node);
    else groupedByKind.set(node.kind, [node]);
  }

  const coords = new Map<string, { x: number; y: number }>();
  const ringOrder: readonly { readonly kind: string; readonly radiusRatio: number }[] = [
    { kind: "concept", radiusRatio: 0.24 },
    { kind: "fact_rule", radiusRatio: 0.44 },
    { kind: "transition_rule", radiusRatio: 0.56 },
    { kind: "method_rule", radiusRatio: 0.64 },
    { kind: "lexicon", radiusRatio: 0.78 },
    { kind: "fact", radiusRatio: 0.94 }
  ];

  for (const ring of ringOrder) {
    const items = groupedByKind.get(ring.kind) ?? [];
    const total = Math.max(1, items.length);
    for (let idx = 0; idx < items.length; idx += 1) {
      const item = items[idx]!;
      const layerOffset = Math.max(0, LAYER_ORDER.indexOf(item.layer)) * 0.035;
      const angle = (idx / total) * Math.PI * 2 - Math.PI / 2;
      const ringRadius = maxRingRadius * Math.min(1, ring.radiusRatio + layerOffset);
      coords.set(item.id, {
        x: centerX + Math.cos(angle) * ringRadius,
        y: centerY + Math.sin(angle) * ringRadius
      });
    }
  }

  // Deterministic lightweight spring attraction along edges + gentle separation
  const adjacency = new Map<string, string[]>();
  for (const edge of snapshot.edges) {
    const fromList = adjacency.get(edge.sourceId);
    if (fromList !== undefined) fromList.push(edge.targetId);
    else adjacency.set(edge.sourceId, [edge.targetId]);
    const toList = adjacency.get(edge.targetId);
    if (toList !== undefined) toList.push(edge.sourceId);
    else adjacency.set(edge.targetId, [edge.sourceId]);
  }

  const inset = Math.round(Math.min(width, height) * 0.07);
  const leftEdge = inset;
  const rightEdge = Math.max(leftEdge + 10, width - inset);
  const topEdge = inset;
  const bottomEdge = Math.max(topEdge + 10, height - inset);

  for (const damping of SPRING_DAMPING_SCHEDULE) {
    for (const node of snapshot.nodes) {
      const point = coords.get(node.id);
      if (point === undefined) continue;
      const neighbors = adjacency.get(node.id);
      if (neighbors === undefined || neighbors.length === 0) continue;

      let pullX = 0;
      let pullY = 0;
      let count = 0;
      for (const neighborId of neighbors) {
        const neighbor = coords.get(neighborId);
        if (neighbor === undefined) continue;
        pullX += neighbor.x - point.x;
        pullY += neighbor.y - point.y;
        count += 1;
      }
      if (count > 0) {
        point.x = Math.min(rightEdge, Math.max(leftEdge, point.x + (pullX / count) * damping));
        point.y = Math.min(bottomEdge, Math.max(topEdge, point.y + (pullY / count) * damping));
      }
    }
  }

  const projectedNodes: ProjectedNodePoint[] = snapshot.nodes.map((node) => {
    const point = coords.get(node.id) ?? { x: centerX, y: centerY };
    const color = resolveNodeColor(node, colorOption, colorCategories, colorRange);
    const radius = nodeRadiusFor(node, sizeOption, sizeCategories, sizeRange);
    return {
      node,
      x: Math.round(point.x * 10) / 10,
      y: Math.round(point.y * 10) / 10,
      radius,
      color,
      xValueLabel: formatDimensionValueLabel(readRawDimensionValue(node, config.xDimension)),
      yValueLabel: formatDimensionValueLabel(readRawDimensionValue(node, config.yDimension)),
      colorValueLabel: formatDimensionValueLabel(readRawDimensionValue(node, colorOption.key)),
      sizeValueLabel: formatDimensionValueLabel(readRawDimensionValue(node, sizeOption.key))
    };
  });

  const positionsById = new Map(projectedNodes.map((pt) => [pt.node.id, pt]));
  return {
    width,
    height,
    nodes: projectedNodes,
    edges: buildEdgeSegments(snapshot.edges, positionsById),
    xTicks: [],
    yTicks: [],
    xLabel: "Topology X",
    yLabel: "Topology Y",
    colorLegend: buildColorLegend(colorOption, colorCategories, colorRange)
  };
}

function buildAxisTicks(
  option: DimensionOption,
  categories: readonly string[],
  numericRange: NumericExtent,
  start: number,
  end: number
): AxisTick[] {
  if (option.valueType === "categorical") {
    const total = categories.length;
    if (total === 0) return [];
    return categories.map((category, idx) => {
      const ratio = total <= 1 ? 0.5 : idx / (total - 1);
      return {
        position: Math.round((start + ratio * (end - start)) * 10) / 10,
        label: category
      };
    });
  }

  const ratios = [0, 0.25, 0.5, 0.75, 1];
  return ratios.map((ratio) => {
    const val = numericRange.low + ratio * (numericRange.high - numericRange.low);
    return {
      position: Math.round((start + ratio * (end - start)) * 10) / 10,
      label: formatDimensionValueLabel(val)
    };
  });
}

/**
 * Projects symbolic model nodes onto any user-chosen 2D dimension pair (X, Y)
 * while mapping Color and Size to independent model dimensions.
 */
export function computeProjectionLayout(
  snapshot: InspectorGraphSnapshot,
  config: ProjectionConfig,
  width: number,
  height: number
): CanvasLayoutResult {
  const options = buildAvailableDimensions(snapshot.dimensions);
  const xOption = findDimensionOption(options, config.xDimension);
  const yOption = findDimensionOption(options, config.yDimension);
  const colorOption = findDimensionOption(options, config.colorDimension);
  const sizeOption = findDimensionOption(options, config.sizeDimension);

  const xCategories = resolveDimensionCategories(snapshot.nodes, xOption);
  const yCategories = resolveDimensionCategories(snapshot.nodes, yOption);
  const colorCategories = resolveDimensionCategories(snapshot.nodes, colorOption);
  const sizeCategories = resolveDimensionCategories(snapshot.nodes, sizeOption);

  const xRange = computeNumericRange(snapshot.nodes, xOption.key);
  const yRange = computeNumericRange(snapshot.nodes, yOption.key);
  const colorRange = computeNumericRange(snapshot.nodes, colorOption.key);
  const sizeRange = computeNumericRange(snapshot.nodes, sizeOption.key);

  const plotLeft = CANVAS_PADDING_LEFT;
  const plotRight = Math.max(plotLeft + 80, width - CANVAS_PADDING_RIGHT);
  const plotTop = CANVAS_PADDING_TOP;
  const plotBottom = Math.max(plotTop + 80, height - CANVAS_PADDING_BOTTOM);

  const plotWidth = plotRight - plotLeft;
  const plotHeight = plotBottom - plotTop;

  // Deterministic small jitter so items sharing identical discrete coordinates stay distinguishable
  const projectedNodes: ProjectedNodePoint[] = snapshot.nodes.map((node) => {
    const normX = normalizeDimensionValue(node, xOption, xCategories, xRange);
    const normY = normalizeDimensionValue(node, yOption, yCategories, yRange);
    const jitterX = (deterministicHashFraction(`${node.id}:x`) - 0.5) * 26;
    const jitterY = (deterministicHashFraction(`${node.id}:y`) - 0.5) * 22;

    const rawX = plotLeft + normX * plotWidth + jitterX;
    const rawY = plotBottom - normY * plotHeight + jitterY;
    const clampedX = Math.min(plotRight - 4, Math.max(plotLeft + 4, rawX));
    const clampedY = Math.min(plotBottom - 4, Math.max(plotTop + 4, rawY));

    return {
      node,
      x: Math.round(clampedX * 10) / 10,
      y: Math.round(clampedY * 10) / 10,
      radius: nodeRadiusFor(node, sizeOption, sizeCategories, sizeRange),
      color: resolveNodeColor(node, colorOption, colorCategories, colorRange),
      xValueLabel: formatDimensionValueLabel(readRawDimensionValue(node, xOption.key)),
      yValueLabel: formatDimensionValueLabel(readRawDimensionValue(node, yOption.key)),
      colorValueLabel: formatDimensionValueLabel(readRawDimensionValue(node, colorOption.key)),
      sizeValueLabel: formatDimensionValueLabel(readRawDimensionValue(node, sizeOption.key))
    };
  });

  const positionsById = new Map(projectedNodes.map((pt) => [pt.node.id, pt]));
  return {
    width,
    height,
    nodes: projectedNodes,
    edges: buildEdgeSegments(snapshot.edges, positionsById),
    xTicks: buildAxisTicks(xOption, xCategories, xRange, plotLeft, plotRight),
    yTicks: buildAxisTicks(yOption, yCategories, yRange, plotBottom, plotTop),
    xLabel: xOption.label,
    yLabel: yOption.label,
    colorLegend: buildColorLegend(colorOption, colorCategories, colorRange)
  };
}

/**
 * Pure client-side snapshot filter mirroring the server inspector API for instant UI updates.
 */
export function applyClientGraphFilter(
  snapshot: InspectorGraphSnapshot,
  filter: GraphFilterState
): InspectorGraphSnapshot {
  const layerSet = filter.layers.length > 0 ? new Set(filter.layers) : undefined;
  const kindSet = filter.kinds.length > 0 ? new Set(filter.kinds) : undefined;
  const gradeSet = filter.grades.length > 0 ? new Set(filter.grades) : undefined;
  const edgeKindSet = filter.edgeKinds.length > 0 ? new Set(filter.edgeKinds) : undefined;
  const needle = filter.search.trim().toLowerCase();

  const minSupportParsed =
    filter.minSupportCount.trim().length > 0 ? Number(filter.minSupportCount) : undefined;
  const maxCounterParsed =
    filter.maxCounterexamples.trim().length > 0 ? Number(filter.maxCounterexamples) : undefined;

  const filteredNodes = snapshot.nodes.filter((node) => {
    if (layerSet !== undefined && !layerSet.has(node.layer)) return false;
    if (kindSet !== undefined && !kindSet.has(node.kind)) return false;
    if (gradeSet !== undefined && !gradeSet.has(node.evidenceGrade)) return false;

    if (needle.length > 0) {
      const matches =
        node.id.toLowerCase().includes(needle) ||
        node.label.toLowerCase().includes(needle) ||
        node.kind.toLowerCase().includes(needle) ||
        node.layer.toLowerCase().includes(needle) ||
        node.evidenceGrade.toLowerCase().includes(needle) ||
        (node.tags?.some((tag) => tag.toLowerCase().includes(needle)) ?? false);
      if (!matches) return false;
    }

    if (minSupportParsed !== undefined && Number.isFinite(minSupportParsed)) {
      const support = node.dimensions.supportCount;
      if (typeof support !== "number" || support < minSupportParsed) return false;
    }

    if (maxCounterParsed !== undefined && Number.isFinite(maxCounterParsed)) {
      const counter = node.dimensions.logicalCounterexampleCount;
      if (typeof counter !== "number" || counter > maxCounterParsed) return false;
    }

    return true;
  });

  const keptIds = new Set(filteredNodes.map((node) => node.id));
  const filteredEdges = snapshot.edges.filter((edge) => {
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

  return {
    ...snapshot,
    nodes: filteredNodes,
    edges: filteredEdges,
    countsByKind,
    countsByLayer
  };
}
