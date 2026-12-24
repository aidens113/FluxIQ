import type {
  InspectorGraphNode,
  InspectorGraphSnapshot,
  KnowledgeLayer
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
import { formatCompactNodeLabel, formatLayerLabel } from "./format";
import type {
  CubeAxisLabel3D,
  CubeAxisSegment3D,
  DimensionOption,
  LayerPlane3D,
  ProjectionConfig,
  Scene3DLayout,
  Vec3,
  WorldEdge3D,
  WorldNode3D
} from "./types";
import {
  LAYER_PLANE_COLOR_TOKENS,
  resolveEdgeColorToken,
  resolveNodeShape
} from "./visuals";

const BASE_NODE_RADIUS_3D = 6.5;
const RADIUS_SPAN_3D = 7.5;
const LAYER_Z_POSITIONS: Readonly<Record<KnowledgeLayer, number>> = {
  l1_global: -0.78,
  l2_environment: -0.26,
  l2_5_workspace: 0.26,
  l3_task: 0.78
};
const KIND_RING_RATIOS: Readonly<Record<string, number>> = {
  concept: 0.28,
  fact_rule: 0.48,
  transition_rule: 0.62,
  method_rule: 0.72,
  lexicon: 0.82,
  fact: 0.91
};
const PLANE_RELAX_WEIGHTS = [0.1, 0.08, 0.05] as const;
const CUBE_HALF_EXTENT = 0.92;
const CUBE_DATA_EXTENT = 0.8;
const NUMERIC_TICK_RATIOS = [0, 0.5, 1] as const;

function hashFraction(seed: string): number {
  let hash = 2166136261;
  for (let idx = 0; idx < seed.length; idx += 1) {
    hash ^= seed.charCodeAt(idx);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) % 10000) / 10000;
}

function clampValue(value: number, low: number, high: number): number {
  return value < low ? low : value > high ? high : value;
}

function findDimension(options: readonly DimensionOption[], key: string): DimensionOption {
  return options.find((opt) => opt.key === key) ?? BUILTIN_DIMENSION_OPTIONS[0]!;
}

function computeDegrees(snapshot: InspectorGraphSnapshot): ReadonlyMap<string, number> {
  const degrees = new Map<string, number>();
  for (const node of snapshot.nodes) degrees.set(node.id, 0);
  for (const edge of snapshot.edges) {
    degrees.set(edge.sourceId, (degrees.get(edge.sourceId) ?? 0) + 1);
    degrees.set(edge.targetId, (degrees.get(edge.targetId) ?? 0) + 1);
  }
  return degrees;
}

function selectLandmarkNodeIds(
  nodes: readonly InspectorGraphNode[],
  degrees: ReadonlyMap<string, number>
): ReadonlySet<string> {
  if (nodes.length === 0) return new Set();
  let totalDegree = 0;
  for (const node of nodes) totalDegree += degrees.get(node.id) ?? 0;
  const meanDegree = totalDegree / nodes.length;
  const landmarks = new Set<string>();
  for (const node of nodes) {
    const degree = degrees.get(node.id) ?? 0;
    if (degree > meanDegree || node.kind === "transition_rule" || node.kind === "method_rule") {
      landmarks.add(node.id);
    }
  }
  if (landmarks.size === 0 && nodes[0] !== undefined) landmarks.add(nodes[0].id);
  return landmarks;
}

function computeBaseRadius(
  node: InspectorGraphNode,
  sizeOption: DimensionOption,
  categories: readonly string[],
  range: NumericExtent
): number {
  return Math.round((BASE_NODE_RADIUS_3D + normalizeDimensionValue(node, sizeOption, categories, range) * RADIUS_SPAN_3D) * 10) / 10;
}

function buildLayerPlanes(): readonly LayerPlane3D[] {
  const extent = 0.96;
  return LAYER_ORDER.map((layer) => {
    const z = LAYER_Z_POSITIONS[layer];
    return {
      layer,
      label: formatLayerLabel(layer),
      z,
      corners: [
        { x: -extent, y: extent, z },
        { x: extent, y: extent, z },
        { x: extent, y: -extent, z },
        { x: -extent, y: -extent, z }
      ],
      labelAnchor: { x: -extent + 0.06, y: extent - 0.08, z },
      colorToken: LAYER_PLANE_COLOR_TOKENS[layer]
    };
  });
}

function buildWorldEdges(snapshot: InspectorGraphSnapshot): readonly WorldEdge3D[] {
  const nodeIds = new Set(snapshot.nodes.map((node) => node.id));
  return snapshot.edges
    .filter((edge) => nodeIds.has(edge.sourceId) && nodeIds.has(edge.targetId))
    .map((edge) => ({
      edge,
      sourceId: edge.sourceId,
      targetId: edge.targetId,
      colorToken: resolveEdgeColorToken(edge.kind)
    }));
}

/**
 * 3D Layered Constellation layout: Knowledge Layers separate Z-planes while
 * semantic kinds form legible concentric rings in X/Y with gentle in-plane spring cohesion.
 */
export function compute3DConstellationLayout(
  snapshot: InspectorGraphSnapshot,
  config: ProjectionConfig
): Scene3DLayout {
  const options = buildAvailableDimensions(snapshot.dimensions);
  const colorOption = findDimension(options, config.colorDimension);
  const sizeOption = findDimension(options, config.sizeDimension);
  const colorCategories = resolveDimensionCategories(snapshot.nodes, colorOption);
  const colorRange = computeNumericRange(snapshot.nodes, colorOption.key);
  const sizeCategories = resolveDimensionCategories(snapshot.nodes, sizeOption);
  const sizeRange = computeNumericRange(snapshot.nodes, sizeOption.key);
  const degrees = computeDegrees(snapshot);

  const buckets = new Map<string, InspectorGraphNode[]>();
  for (const node of snapshot.nodes) {
    const key = `${node.layer}:${node.kind}`;
    const list = buckets.get(key);
    if (list !== undefined) list.push(node);
    else buckets.set(key, [node]);
  }

  const coords = new Map<string, { x: number; y: number; z: number }>();
  for (const layer of LAYER_ORDER) {
    const baseZ = LAYER_Z_POSITIONS[layer];
    for (let kindIdx = 0; kindIdx < NODE_KIND_ORDER.length; kindIdx += 1) {
      const kind = NODE_KIND_ORDER[kindIdx]!;
      const group = buckets.get(`${layer}:${kind}`) ?? [];
      const radius = KIND_RING_RATIOS[kind] ?? 0.55;
      const phaseOffset = kindIdx * 0.55 + LAYER_ORDER.indexOf(layer) * 0.35;

      for (let idx = 0; idx < group.length; idx += 1) {
        const node = group[idx]!;
        const angle = (idx / Math.max(1, group.length)) * Math.PI * 2 + phaseOffset;
        const stratumVal = typeof node.dimensions.stratum === "number" ? node.dimensions.stratum : 0;
        const zMicro = clampValue((stratumVal - 1) * 0.03, -0.07, 0.07);
        coords.set(node.id, {
          x: Math.cos(angle) * radius,
          y: Math.sin(angle) * radius,
          z: baseZ + zMicro
        });
      }
    }
  }

  const adjacency = new Map<string, string[]>();
  for (const edge of snapshot.edges) {
    const srcList = adjacency.get(edge.sourceId);
    if (srcList !== undefined) srcList.push(edge.targetId);
    else adjacency.set(edge.sourceId, [edge.targetId]);
    const tgtList = adjacency.get(edge.targetId);
    if (tgtList !== undefined) tgtList.push(edge.sourceId);
    else adjacency.set(edge.targetId, [edge.sourceId]);
  }

  for (const weight of PLANE_RELAX_WEIGHTS) {
    for (const node of snapshot.nodes) {
      const pt = coords.get(node.id);
      const neighbors = adjacency.get(node.id);
      if (pt === undefined || neighbors === undefined || neighbors.length === 0) continue;
      let sumX = 0;
      let sumY = 0;
      let count = 0;
      for (const neighborId of neighbors) {
        const nb = coords.get(neighborId);
        if (nb === undefined) continue;
        sumX += nb.x - pt.x;
        sumY += nb.y - pt.y;
        count += 1;
      }
      if (count > 0) {
        pt.x = clampValue(pt.x + (sumX / count) * weight, -0.9, 0.9);
        pt.y = clampValue(pt.y + (sumY / count) * weight, -0.9, 0.9);
      }
    }
  }

  const worldNodes: WorldNode3D[] = snapshot.nodes.map((node) => {
    const pos = coords.get(node.id) ?? { x: 0, y: 0, z: 0 };
    return {
      node,
      position: { x: pos.x, y: pos.y, z: pos.z },
      baseRadius: computeBaseRadius(node, sizeOption, sizeCategories, sizeRange),
      shape: resolveNodeShape(node.kind),
      colorToken: resolveNodeColor(node, colorOption, colorCategories, colorRange),
      degree: degrees.get(node.id) ?? 0,
      xValueLabel: formatDimensionValueLabel(readRawDimensionValue(node, config.xDimension)),
      yValueLabel: formatDimensionValueLabel(readRawDimensionValue(node, config.yDimension)),
      zValueLabel: formatLayerLabel(node.layer),
      colorValueLabel: formatDimensionValueLabel(readRawDimensionValue(node, colorOption.key)),
      sizeValueLabel: formatDimensionValueLabel(readRawDimensionValue(node, sizeOption.key))
    };
  });

  return {
    mode: "3d_web",
    nodes: worldNodes,
    edges: buildWorldEdges(snapshot),
    layerPlanes: buildLayerPlanes(),
    cubeEdges: [],
    cubeLabels: [],
    landmarkNodeIds: selectLandmarkNodeIds(snapshot.nodes, degrees),
    xLabel: "Cluster X",
    yLabel: "Cluster Y",
    zLabel: "Knowledge Layer (Z)",
    colorLegend: buildColorLegend(colorOption, colorCategories, colorRange)
  };
}

function buildCubeWireframe(): readonly CubeAxisSegment3D[] {
  const e = CUBE_HALF_EXTENT;
  const c000: Vec3 = { x: -e, y: -e, z: -e }, c100: Vec3 = { x: e, y: -e, z: -e };
  const c010: Vec3 = { x: -e, y: e, z: -e }, c110: Vec3 = { x: e, y: e, z: -e };
  const c001: Vec3 = { x: -e, y: -e, z: e }, c101: Vec3 = { x: e, y: -e, z: e };
  const c011: Vec3 = { x: -e, y: e, z: e }, c111: Vec3 = { x: e, y: e, z: e };
  return [
    { id: "axis-x", from: c000, to: c100, primaryAxis: "x" },
    { id: "axis-y", from: c000, to: c010, primaryAxis: "y" },
    { id: "axis-z", from: c000, to: c001, primaryAxis: "z" },
    { id: "e-top-back", from: c010, to: c110 },
    { id: "e-right-back", from: c100, to: c110 },
    { id: "e-bottom-front", from: c001, to: c101 },
    { id: "e-top-front", from: c011, to: c111 },
    { id: "e-left-front", from: c001, to: c011 },
    { id: "e-right-front", from: c101, to: c111 },
    { id: "e-bottom-right", from: c100, to: c101 },
    { id: "e-top-left", from: c010, to: c011 },
    { id: "e-top-right", from: c110, to: c111 }
  ];
}

function buildCubeAxisLabels(
  axis: "x" | "y" | "z",
  option: DimensionOption,
  categories: readonly string[],
  range: NumericExtent
): readonly CubeAxisLabel3D[] {
  const e = CUBE_HALF_EXTENT;
  const labels: CubeAxisLabel3D[] = [];
  const titlePos: Vec3 =
    axis === "x"
      ? { x: 0, y: -e - 0.16, z: -e - 0.08 }
      : axis === "y"
        ? { x: -e - 0.16, y: 0, z: -e - 0.08 }
        : { x: -e - 0.16, y: -e - 0.12, z: 0 };

  labels.push({ id: `${axis}-title`, text: `${axis.toUpperCase()}: ${option.label}`, position: titlePos, kind: "title", axis });

  const tickPairs: readonly { readonly ratio: number; readonly text: string }[] =
    option.valueType === "categorical"
      ? categories.map((cat, idx) => ({
          ratio: categories.length <= 1 ? 0.5 : idx / (categories.length - 1),
          text: formatCompactNodeLabel(cat)
        }))
      : NUMERIC_TICK_RATIOS.map((ratio) => ({
          ratio,
          text: formatDimensionValueLabel(range.low + ratio * (range.high - range.low))
        }));

  for (let idx = 0; idx < tickPairs.length; idx += 1) {
    const tick = tickPairs[idx]!;
    const coord = -CUBE_DATA_EXTENT + tick.ratio * CUBE_DATA_EXTENT * 2;
    const position: Vec3 =
      axis === "x"
        ? { x: coord, y: -e - 0.06, z: -e }
        : axis === "y"
          ? { x: -e - 0.06, y: coord, z: -e }
          : { x: -e - 0.06, y: -e, z: coord };
    labels.push({ id: `${axis}-tick-${idx}`, text: tick.text, position, kind: "tick", axis });
  }
  return labels;
}

/**
 * 3D Multi-Dimensional Cube layout: maps ANY 3 chosen model dimensions to X, Y, Z
 * inside a drawn 3D wireframe bounding cube, plus Color and Size dimensions.
 */
export function compute3DAxesCubeLayout(
  snapshot: InspectorGraphSnapshot,
  config: ProjectionConfig
): Scene3DLayout {
  const options = buildAvailableDimensions(snapshot.dimensions);
  const xOption = findDimension(options, config.xDimension);
  const yOption = findDimension(options, config.yDimension);
  const zOption = findDimension(options, config.zDimension);
  const colorOption = findDimension(options, config.colorDimension);
  const sizeOption = findDimension(options, config.sizeDimension);

  const xCats = resolveDimensionCategories(snapshot.nodes, xOption);
  const yCats = resolveDimensionCategories(snapshot.nodes, yOption);
  const zCats = resolveDimensionCategories(snapshot.nodes, zOption);
  const colorCats = resolveDimensionCategories(snapshot.nodes, colorOption);
  const sizeCats = resolveDimensionCategories(snapshot.nodes, sizeOption);

  const xRange = computeNumericRange(snapshot.nodes, xOption.key);
  const yRange = computeNumericRange(snapshot.nodes, yOption.key);
  const zRange = computeNumericRange(snapshot.nodes, zOption.key);
  const colorRange = computeNumericRange(snapshot.nodes, colorOption.key);
  const sizeRange = computeNumericRange(snapshot.nodes, sizeOption.key);
  const degrees = computeDegrees(snapshot);

  const worldNodes: WorldNode3D[] = snapshot.nodes.map((node) => {
    const nx = normalizeDimensionValue(node, xOption, xCats, xRange);
    const ny = normalizeDimensionValue(node, yOption, yCats, yRange);
    const nz = normalizeDimensionValue(node, zOption, zCats, zRange);
    const jx = (hashFraction(`${node.id}:3dx`) - 0.5) * 0.11;
    const jy = (hashFraction(`${node.id}:3dy`) - 0.5) * 0.11;
    const jz = (hashFraction(`${node.id}:3dz`) - 0.5) * 0.11;

    return {
      node,
      position: {
        x: clampValue(-CUBE_DATA_EXTENT + nx * CUBE_DATA_EXTENT * 2 + jx, -0.88, 0.88),
        y: clampValue(-CUBE_DATA_EXTENT + ny * CUBE_DATA_EXTENT * 2 + jy, -0.88, 0.88),
        z: clampValue(-CUBE_DATA_EXTENT + nz * CUBE_DATA_EXTENT * 2 + jz, -0.88, 0.88)
      },
      baseRadius: computeBaseRadius(node, sizeOption, sizeCats, sizeRange),
      shape: resolveNodeShape(node.kind),
      colorToken: resolveNodeColor(node, colorOption, colorCats, colorRange),
      degree: degrees.get(node.id) ?? 0,
      xValueLabel: formatDimensionValueLabel(readRawDimensionValue(node, xOption.key)),
      yValueLabel: formatDimensionValueLabel(readRawDimensionValue(node, yOption.key)),
      zValueLabel: formatDimensionValueLabel(readRawDimensionValue(node, zOption.key)),
      colorValueLabel: formatDimensionValueLabel(readRawDimensionValue(node, colorOption.key)),
      sizeValueLabel: formatDimensionValueLabel(readRawDimensionValue(node, sizeOption.key))
    };
  });

  return {
    mode: "3d_axes",
    nodes: worldNodes,
    edges: buildWorldEdges(snapshot),
    layerPlanes: [],
    cubeEdges: buildCubeWireframe(),
    cubeLabels: [
      ...buildCubeAxisLabels("x", xOption, xCats, xRange),
      ...buildCubeAxisLabels("y", yOption, yCats, yRange),
      ...buildCubeAxisLabels("z", zOption, zCats, zRange)
    ],
    landmarkNodeIds: selectLandmarkNodeIds(snapshot.nodes, degrees),
    xLabel: xOption.label,
    yLabel: yOption.label,
    zLabel: zOption.label,
    colorLegend: buildColorLegend(colorOption, colorCats, colorRange)
  };
}
