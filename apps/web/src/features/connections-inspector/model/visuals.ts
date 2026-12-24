import type {
  InspectorEdgeKind,
  InspectorNodeKind,
  KnowledgeLayer
} from "fluxiq/connections/inspector";
import type { LegendSwatch, NodeShapeKind } from "./types";

export const NODE_SHAPE_BY_KIND: Readonly<Record<InspectorNodeKind, NodeShapeKind>> = {
  concept: "hexagon",
  fact: "circle",
  lexicon: "diamond",
  fact_rule: "rounded_square",
  transition_rule: "triangle",
  method_rule: "octagon"
};

export const NODE_SHAPE_LABELS: Readonly<Record<NodeShapeKind, string>> = {
  hexagon: "Hexagon",
  circle: "Circle",
  diamond: "Diamond",
  rounded_square: "Rounded Square",
  triangle: "Triangle",
  octagon: "Octagon"
};

export const LAYER_PLANE_COLOR_TOKENS: Readonly<Record<KnowledgeLayer, string>> = {
  l1_global: "var(--text-soft)",
  l2_environment: "var(--accent)",
  l2_5_workspace: "var(--success)",
  l3_task: "var(--warning)"
};

export const EDGE_COLOR_TOKEN_MAP: Readonly<Record<InspectorEdgeKind, string>> = {
  is_a: "var(--accent)",
  part_of: "var(--accent)",
  contains: "var(--accent)",
  indicates: "var(--text-soft)",
  negates: "var(--danger)",
  has_property: "var(--muted)",
  grounds_concept: "var(--muted)",
  depends_on: "var(--warning)",
  asserts: "var(--success)",
  decomposes_into: "var(--accent)",
  derived_from: "var(--success)",
  refines: "var(--warning)",
  conflicts_with: "var(--danger)",
  shadows: "var(--danger)"
};

export function resolveNodeShape(kind: InspectorNodeKind): NodeShapeKind {
  return NODE_SHAPE_BY_KIND[kind];
}

export function resolveEdgeColorToken(kind: InspectorEdgeKind): string {
  return EDGE_COLOR_TOKEN_MAP[kind];
}

export function buildEdgeLegend(edgeKinds: readonly InspectorEdgeKind[]): readonly LegendSwatch[] {
  return edgeKinds.map((kind) => ({
    label: kind.replace(/_/g, " "),
    color: EDGE_COLOR_TOKEN_MAP[kind]
  }));
}
