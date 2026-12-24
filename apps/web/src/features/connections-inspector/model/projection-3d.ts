import type {
  Camera3DState,
  ProjectedCubeLabel3D,
  ProjectedCubeSegment3D,
  ProjectedEdge3D,
  ProjectedLayerPlane3D,
  ProjectedNode3D,
  ProjectedPoint2D,
  ProjectedScene3D,
  Scene3DLayout,
  Vec3
} from "./types";

export const DEFAULT_CAMERA_3D: Camera3DState = {
  yaw: 0.56,
  pitch: 0.34,
  distance: 3.15,
  panX: 0,
  panY: 0,
  fov: 540
};

function clampNumber(value: number, low: number, high: number): number {
  return value < low ? low : value > high ? high : value;
}

/**
 * Rotates a 3D point by yaw (around Y) followed by pitch (around X).
 */
export function rotateVec3(point: Vec3, yaw: number, pitch: number): Vec3 {
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const rx = point.x * cosY + point.z * sinY;
  const rz1 = -point.x * sinY + point.z * cosY;

  const cosP = Math.cos(pitch);
  const sinP = Math.sin(pitch);
  const ry = point.y * cosP - rz1 * sinP;
  const rz = point.y * sinP + rz1 * cosP;

  return { x: rx, y: ry, z: rz };
}

/**
 * Perspective-projects one 3D world point onto 2D viewport screen coordinates.
 */
export function projectVec3(
  point: Vec3,
  camera: Camera3DState,
  width: number,
  height: number
): ProjectedPoint2D {
  const rotated = rotateVec3(point, camera.yaw, camera.pitch);
  const depth = camera.distance - rotated.z;
  const visible = depth > 0.2;
  const safeDepth = visible ? depth : 0.2;
  const viewportScale = Math.min(width, height) / 520;
  const projectionFactor = (camera.fov * viewportScale) / safeDepth;

  return {
    x: Math.round((width / 2 + camera.panX + rotated.x * projectionFactor) * 10) / 10,
    y: Math.round((height / 2 + camera.panY - rotated.y * projectionFactor) * 10) / 10,
    depth,
    scale: projectionFactor / 200,
    visible
  };
}

/**
 * Projects an entire 3D scene through the perspective camera and z-sorts nodes,
 * edges, and layer planes back-to-front with depth-based scale and opacity cueing.
 */
export function projectScene3D(
  scene: Scene3DLayout,
  camera: Camera3DState,
  width: number,
  height: number
): ProjectedScene3D {
  const projectedNodeMap = new Map<string, ProjectedNode3D>();
  const projectedNodes: ProjectedNode3D[] = [];

  for (const world of scene.nodes) {
    const pt = projectVec3(world.position, camera, width, height);
    const depthRatio = clampNumber((pt.depth - (camera.distance - 1.5)) / 3.0, 0, 1);
    const depthOpacity = Math.round((1 - depthRatio * 0.56) * 100) / 100;
    const screenRadius = Math.round(world.baseRadius * clampNumber(pt.scale, 0.5, 2.2) * 10) / 10;

    const projected: ProjectedNode3D = {
      world,
      screenX: pt.x,
      screenY: pt.y,
      depth: pt.depth,
      scale: pt.scale,
      screenRadius,
      depthOpacity,
      visible: pt.visible
    };
    projectedNodeMap.set(world.node.id, projected);
    projectedNodes.push(projected);
  }

  projectedNodes.sort((a, b) => {
    const diff = b.depth - a.depth;
    return diff !== 0 ? diff : a.world.node.id.localeCompare(b.world.node.id);
  });

  const projectedEdges: ProjectedEdge3D[] = [];
  for (const worldEdge of scene.edges) {
    const src = projectedNodeMap.get(worldEdge.sourceId);
    const tgt = projectedNodeMap.get(worldEdge.targetId);
    if (src === undefined || tgt === undefined) continue;
    const avgDepth = (src.depth + tgt.depth) / 2;
    projectedEdges.push({
      world: worldEdge,
      x1: src.screenX,
      y1: src.screenY,
      x2: tgt.screenX,
      y2: tgt.screenY,
      averageDepth: avgDepth,
      depthOpacity: Math.min(src.depthOpacity, tgt.depthOpacity),
      targetScreenRadius: tgt.screenRadius,
      visible: src.visible && tgt.visible
    });
  }
  projectedEdges.sort((a, b) => b.averageDepth - a.averageDepth);

  const projectedPlanes: ProjectedLayerPlane3D[] = scene.layerPlanes
    .map((plane) => {
      const screenCorners = plane.corners.map((corner) => projectVec3(corner, camera, width, height));
      const labelPoint = projectVec3(plane.labelAnchor, camera, width, height);
      const averageDepth =
        screenCorners.reduce((acc, corner) => acc + corner.depth, 0) / screenCorners.length;
      return { plane, screenCorners, labelPoint, averageDepth };
    })
    .sort((a, b) => b.averageDepth - a.averageDepth);

  const projectedCubeEdges: ProjectedCubeSegment3D[] = scene.cubeEdges.map((segment) => ({
    segment,
    from: projectVec3(segment.from, camera, width, height),
    to: projectVec3(segment.to, camera, width, height)
  }));

  const projectedCubeLabels: ProjectedCubeLabel3D[] = scene.cubeLabels.map((label) => ({
    label,
    point: projectVec3(label.position, camera, width, height)
  }));

  return {
    width,
    height,
    mode: scene.mode,
    nodes: projectedNodes,
    edges: projectedEdges,
    layerPlanes: projectedPlanes,
    cubeEdges: projectedCubeEdges,
    cubeLabels: projectedCubeLabels,
    landmarkNodeIds: scene.landmarkNodeIds
  };
}
