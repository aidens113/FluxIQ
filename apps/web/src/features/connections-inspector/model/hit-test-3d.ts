import type { HitTestResult3D, ProjectedScene3D } from "./types";

export type HitTestOptions = {
  readonly includeEdges?: boolean;
  readonly nodeHitPadding?: number;
  readonly edgeHitTolerance?: number;
};

/**
 * Shortest Euclidean distance from point (px, py) to the finite line segment (x1, y1)-(x2, y2).
 */
export function pointToSegmentDistance(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq <= 1e-6) {
    return Math.hypot(px - x1, py - y1);
  }
  const rawT = ((px - x1) * dx + (py - y1) * dy) / lengthSq;
  const t = rawT < 0 ? 0 : rawT > 1 ? 1 : rawT;
  const closestX = x1 + t * dx;
  const closestY = y1 + t * dy;
  return Math.hypot(px - closestX, py - closestY);
}

/**
 * Performs exact front-to-back hit-testing on a projected 3D scene.
 * Nodes are tested first (nearest to camera first) by projected screen radius,
 * followed by projected edges using screen-space point-to-segment distance.
 */
export function hitTestScene3D(
  projected: ProjectedScene3D,
  screenX: number,
  screenY: number,
  options?: HitTestOptions
): HitTestResult3D {
  const nodeHitPadding = options?.nodeHitPadding ?? 5;
  const edgeHitTolerance = options?.edgeHitTolerance ?? 7;
  const includeEdges = options?.includeEdges ?? true;

  // Projected nodes are stored back-to-front; iterate in reverse for front-to-back priority.
  for (let idx = projected.nodes.length - 1; idx >= 0; idx -= 1) {
    const node = projected.nodes[idx]!;
    if (!node.visible) continue;
    const hitRadius = Math.max(node.screenRadius + nodeHitPadding, 9);
    const dist = Math.hypot(screenX - node.screenX, screenY - node.screenY);
    if (dist <= hitRadius) {
      return { kind: "node", node };
    }
  }

  if (!includeEdges) return null;

  let bestEdge = projected.edges[0];
  let bestDistance: number | undefined;
  for (let idx = projected.edges.length - 1; idx >= 0; idx -= 1) {
    const edge = projected.edges[idx]!;
    if (!edge.visible) continue;
    const dist = pointToSegmentDistance(screenX, screenY, edge.x1, edge.y1, edge.x2, edge.y2);
    if (dist <= edgeHitTolerance && (bestDistance === undefined || dist < bestDistance)) {
      bestDistance = dist;
      bestEdge = edge;
    }
  }

  if (bestDistance !== undefined && bestEdge !== undefined) {
    return { kind: "edge", edge: bestEdge };
  }

  return null;
}
