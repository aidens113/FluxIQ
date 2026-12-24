import type { InspectorGraphSnapshot } from "fluxiq/connections/inspector";

/**
 * Adds the nodes, edges and dimensions of `incoming` that `base` lacks, keeping `base`'s copy
 * of anything both hold. A streamed neighborhood therefore grows the graph without moving or
 * replacing what the person is already looking at.
 */
export function mergeGraphSnapshots(base: InspectorGraphSnapshot, incoming: InspectorGraphSnapshot): InspectorGraphSnapshot {
  const nodeIds = new Set(base.nodes.map((node) => node.id));
  const edgeIds = new Set(base.edges.map((edge) => edge.id));
  const dimensionKeys = new Set(base.dimensions.map((dimension) => dimension.key));
  const nodes = [...base.nodes, ...incoming.nodes.filter((node) => !nodeIds.has(node.id))];
  const keptIds = new Set(nodes.map((node) => node.id));
  const edges = [
    ...base.edges,
    ...incoming.edges.filter((edge) => !edgeIds.has(edge.id) && keptIds.has(edge.sourceId) && keptIds.has(edge.targetId))
  ];
  const packIds = [...new Set([...base.packIds, ...incoming.packIds])];
  return {
    ...base,
    packIds,
    nodes,
    edges,
    dimensions: [...base.dimensions, ...incoming.dimensions.filter((dimension) => !dimensionKeys.has(dimension.key))]
  };
}
