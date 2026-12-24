import { describe, expect, it } from "vitest";
import type { InspectorGraphSnapshot } from "fluxiq/connections/inspector";
import { mergeGraphSnapshots } from "../model";

function snapshot(nodeIds: readonly string[], edges: readonly [string, string][]): InspectorGraphSnapshot {
  return {
    modelDigest: "d".repeat(64),
    packIds: ["pack.a"],
    generatedAtMs: 1,
    dimensions: [],
    nodes: nodeIds.map((id) => ({ id, kind: "concept", label: id, layer: "l1_global", evidenceGrade: "promoted", dimensions: {} })),
    edges: edges.map(([sourceId, targetId]) => ({ id: `${sourceId}->${targetId}`, kind: "is_a", sourceId, targetId }))
  } as unknown as InspectorGraphSnapshot;
}

describe("mergeGraphSnapshots", () => {
  it("adds only new nodes and edges, keeping the existing graph untouched", () => {
    const base = snapshot(["mug", "cup"], [["mug", "cup"]]);
    const incoming = snapshot(["cup", "vessel"], [["mug", "cup"], ["cup", "vessel"]]);
    const merged = mergeGraphSnapshots(base, incoming);
    expect(merged.nodes.map((node) => node.id)).toEqual(["mug", "cup", "vessel"]);
    expect(merged.edges.map((edge) => edge.id)).toEqual(["mug->cup", "cup->vessel"]);
    expect(merged.nodes[0]).toBe(base.nodes[0]);
  });

  it("drops an incoming edge whose endpoint is in neither graph", () => {
    const merged = mergeGraphSnapshots(snapshot(["mug"], []), snapshot(["cup"], [["cup", "missing"]]));
    expect(merged.edges).toEqual([]);
  });
});
