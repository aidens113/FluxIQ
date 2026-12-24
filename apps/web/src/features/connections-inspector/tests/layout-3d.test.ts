import { describe, expect, it } from "vitest";
import { createDefaultConnectionsInspectorService } from "fluxiq/connections/inspector";
import {
  DEFAULT_CAMERA_3D,
  DEFAULT_PROJECTION_CONFIG,
  NODE_SHAPE_BY_KIND,
  compute3DAxesCubeLayout,
  compute3DConstellationLayout,
  computeNeighborhood,
  describeEdgeConnection,
  hitTestScene3D,
  pointToSegmentDistance,
  projectScene3D,
  projectVec3,
  rotateVec3
} from "..";

describe("connections-inspector 3D projection, neighborhood, and hit-testing", () => {
  const service = createDefaultConnectionsInspectorService();
  const snapshot = service.getGraphSnapshot();

  it("rotates and perspective-projects 3D points with depth scaling", () => {
    const near = projectVec3({ x: 0.4, y: 0.2, z: 0.8 }, DEFAULT_CAMERA_3D, 920, 540);
    const far = projectVec3({ x: 0.4, y: 0.2, z: -0.8 }, DEFAULT_CAMERA_3D, 920, 540);
    expect(near.visible).toBe(true);
    expect(far.visible).toBe(true);

    const rot0 = rotateVec3({ x: 1, y: 0, z: 0 }, 0, 0);
    expect(rot0).toEqual({ x: 1, y: 0, z: 0 });
    const rot90 = rotateVec3({ x: 1, y: 0, z: 0 }, Math.PI / 2, 0);
    expect(Math.abs(rot90.x)).toBeLessThan(1e-6);
    expect(Math.abs(rot90.z + 1)).toBeLessThan(1e-6);
  });

  it("builds deterministic 3D Constellation layout separating knowledge layers across Z-planes", () => {
    const first = compute3DConstellationLayout(snapshot, DEFAULT_PROJECTION_CONFIG);
    const second = compute3DConstellationLayout(snapshot, DEFAULT_PROJECTION_CONFIG);

    expect(first.mode).toBe("3d_web");
    expect(first.nodes.length).toBe(snapshot.nodes.length);
    expect(first.edges.length).toBe(snapshot.edges.length);
    expect(first.layerPlanes.length).toBe(4);
    expect(first.landmarkNodeIds.size).toBeGreaterThan(0);
    expect(first.nodes.map((n) => [n.node.id, n.position])).toEqual(
      second.nodes.map((n) => [n.node.id, n.position])
    );

    // Every node receives its semantic shape
    for (const item of first.nodes) {
      expect(item.shape).toBe(NODE_SHAPE_BY_KIND[item.node.kind]);
    }

    // L1 Global Z-plane sits behind L2 Environment Z-plane
    const l1Node = first.nodes.find((n) => n.node.layer === "l1_global");
    const l2Node = first.nodes.find((n) => n.node.layer === "l2_environment");
    expect(l1Node).toBeDefined();
    expect(l2Node).toBeDefined();
    expect(l1Node!.position.z).toBeLessThan(l2Node!.position.z);
  });

  it("builds 3D Multi-Dimensional Cube with X, Y, Z axes wireframe and labels", () => {
    const cube = compute3DAxesCubeLayout(snapshot, {
      xDimension: "evidenceGrade",
      yDimension: "supportCount",
      zDimension: "specificity",
      colorDimension: "layer",
      sizeDimension: "degree"
    });

    expect(cube.mode).toBe("3d_axes");
    expect(cube.cubeEdges.length).toBe(12);
    expect(cube.cubeEdges.filter((edge) => edge.primaryAxis !== undefined).length).toBe(3);
    expect(cube.xLabel).toBe("Evidence Grade");
    expect(cube.yLabel).toBe("Support Count");
    expect(cube.zLabel).toBe("Specificity");
    expect(cube.cubeLabels.some((lbl) => lbl.text === "Z: Specificity")).toBe(true);

    const projected = projectScene3D(cube, DEFAULT_CAMERA_3D, 920, 540);
    // Nodes must be z-sorted back-to-front (descending depth)
    for (let idx = 1; idx < projected.nodes.length; idx += 1) {
      expect(projected.nodes[idx - 1]!.depth).toBeGreaterThanOrEqual(projected.nodes[idx]!.depth);
    }
  });

  it("computes 1-hop and 2-hop neighborhoods and plain-English edge descriptions", () => {
    const firstEdge = snapshot.edges[0]!;
    const hop1 = computeNeighborhood(snapshot, firstEdge.sourceId, 1);
    expect(hop1.nodeIds.has(firstEdge.sourceId)).toBe(true);
    expect(hop1.nodeIds.has(firstEdge.targetId)).toBe(true);
    expect(hop1.edgeIds.has(firstEdge.id)).toBe(true);

    const hop2 = computeNeighborhood(snapshot, firstEdge.sourceId, 2);
    expect(hop2.nodeIds.size).toBeGreaterThanOrEqual(hop1.nodeIds.size);
    expect(hop2.edgeIds.size).toBeGreaterThanOrEqual(hop1.edgeIds.size);

    const missing = computeNeighborhood(snapshot, "nonexistent.node", 1);
    expect(missing.nodeIds.size).toBe(0);

    const isAEdge = snapshot.edges.find((edge) => edge.kind === "is_a") ?? firstEdge;
    const described = describeEdgeConnection(snapshot, isAEdge);
    expect(described.sourceNode?.id).toBe(isAEdge.sourceId);
    expect(described.targetNode?.id).toBe(isAEdge.targetId);
    expect(described.plainEnglish.length).toBeGreaterThan(8);
    if (isAEdge.kind === "is_a") {
      expect(described.plainEnglish).toContain("is a subtype of");
    }
  });

  it("hit-tests projected 3D nodes front-to-back and projected 3D edges accurately", () => {
    expect(pointToSegmentDistance(5, 3, 0, 0, 10, 0)).toBeCloseTo(3, 5);
    expect(pointToSegmentDistance(0, 0, 0, 0, 0, 0)).toBe(0);

    const scene = compute3DConstellationLayout(snapshot, DEFAULT_PROJECTION_CONFIG);
    const projected = projectScene3D(scene, DEFAULT_CAMERA_3D, 920, 540);

    // Front-most node hit test returns that exact node
    const frontNode = projected.nodes[projected.nodes.length - 1]!;
    const nodeHit = hitTestScene3D(projected, frontNode.screenX, frontNode.screenY);
    expect(nodeHit?.kind).toBe("node");
    if (nodeHit?.kind === "node") {
      expect(nodeHit.node.world.node.id).toBe(frontNode.world.node.id);
    }

    // Edge midpoint hit test (find an edge whose midpoint isn't sitting directly under a node)
    const testEdge = projected.edges.find((edge) => {
      const mx = (edge.x1 + edge.x2) / 2;
      const my = (edge.y1 + edge.y2) / 2;
      const dist = Math.hypot(edge.x2 - edge.x1, edge.y2 - edge.y1);
      if (dist < 40) return false;
      return !projected.nodes.some(
        (n) => Math.hypot(mx - n.screenX, my - n.screenY) <= Math.max(n.screenRadius + 6, 10)
      );
    });
    expect(testEdge).toBeDefined();
    const midX = (testEdge!.x1 + testEdge!.x2) / 2;
    const midY = (testEdge!.y1 + testEdge!.y2) / 2;
    const edgeHit = hitTestScene3D(projected, midX, midY);
    expect(edgeHit?.kind).toBe("edge");

    // Empty corner misses cleanly
    const miss = hitTestScene3D(projected, 2, 2);
    expect(miss).toBeNull();
  });
});
