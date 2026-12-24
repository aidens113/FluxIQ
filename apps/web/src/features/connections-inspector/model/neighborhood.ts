import type {
  InspectorEdgeKind,
  InspectorGraphEdge,
  InspectorGraphNode,
  InspectorGraphSnapshot
} from "fluxiq/connections/inspector";
import { formatEdgeKindLabel } from "./format";
import type { EdgeConnectionDescription, NeighborhoodResult } from "./types";

const EDGE_RELATION_PHRASES: Readonly<Record<InspectorEdgeKind, string>> = {
  is_a: "is a subtype of",
  part_of: "is a part of",
  contains: "contains",
  indicates: "indicates",
  negates: "negates",
  has_property: "has property",
  grounds_concept: "grounds concept",
  depends_on: "depends on",
  asserts: "asserts",
  decomposes_into: "decomposes into",
  derived_from: "is derived from",
  refines: "refines",
  conflicts_with: "conflicts with",
  shadows: "shadows"
};

/**
 * Computes the 1-hop or 2-hop ego-network around a focused symbolic node
 * so clicking any node highlights its immediate connections and dims unrelated clutter.
 */
export function computeNeighborhood(
  snapshot: InspectorGraphSnapshot,
  focusNodeId: string,
  depth: 1 | 2
): NeighborhoodResult {
  const nodesById = new Map<string, InspectorGraphNode>();
  for (const node of snapshot.nodes) {
    nodesById.set(node.id, node);
  }

  const nodeIds = new Set<string>();
  const edgeIds = new Set<string>();
  const incomingEdges: InspectorGraphEdge[] = [];
  const outgoingEdges: InspectorGraphEdge[] = [];

  if (!nodesById.has(focusNodeId)) {
    return {
      focusNodeId,
      depth,
      nodeIds,
      edgeIds,
      incomingEdges,
      outgoingEdges,
      neighborNodesById: new Map()
    };
  }

  nodeIds.add(focusNodeId);
  const hop1Ids = new Set<string>();

  for (const edge of snapshot.edges) {
    if (edge.targetId === focusNodeId) {
      incomingEdges.push(edge);
      edgeIds.add(edge.id);
      hop1Ids.add(edge.sourceId);
      nodeIds.add(edge.sourceId);
    } else if (edge.sourceId === focusNodeId) {
      outgoingEdges.push(edge);
      edgeIds.add(edge.id);
      hop1Ids.add(edge.targetId);
      nodeIds.add(edge.targetId);
    }
  }

  if (depth === 2 && hop1Ids.size > 0) {
    for (const edge of snapshot.edges) {
      const touchesHop1 = hop1Ids.has(edge.sourceId) || hop1Ids.has(edge.targetId);
      if (!touchesHop1) continue;
      edgeIds.add(edge.id);
      nodeIds.add(edge.sourceId);
      nodeIds.add(edge.targetId);
    }
  }

  const neighborNodesById = new Map<string, InspectorGraphNode>();
  for (const id of nodeIds) {
    const node = nodesById.get(id);
    if (node !== undefined) {
      neighborNodesById.set(id, node);
    }
  }

  return {
    focusNodeId,
    depth,
    nodeIds,
    edgeIds,
    incomingEdges,
    outgoingEdges,
    neighborNodesById
  };
}

/**
 * Generates a clear plain-English explanation of any directed symbolic edge
 * along with its resolved source and target node metadata.
 */
export function describeEdgeConnection(
  snapshot: InspectorGraphSnapshot,
  edge: InspectorGraphEdge
): EdgeConnectionDescription {
  const sourceNode = snapshot.nodes.find((node) => node.id === edge.sourceId);
  const targetNode = snapshot.nodes.find((node) => node.id === edge.targetId);
  const sourceText = sourceNode?.label ?? edge.sourceId;
  const targetText = targetNode?.label ?? edge.targetId;
  const verbPhrase = EDGE_RELATION_PHRASES[edge.kind] ?? formatEdgeKindLabel(edge.kind);
  const qualifier = edge.label !== undefined && edge.label.length > 0 ? ` (${edge.label})` : "";

  return {
    edge,
    sourceNode,
    targetNode,
    relationLabel: formatEdgeKindLabel(edge.kind),
    plainEnglish: `${sourceText} ${verbPhrase} ${targetText}${qualifier}`
  };
}
