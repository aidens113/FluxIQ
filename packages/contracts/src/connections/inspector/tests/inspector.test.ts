import { describe, expect, it } from "vitest";
import {
  inspectorDimensionDescriptorSchema,
  inspectorGraphEdgeSchema,
  inspectorGraphNodeSchema,
  inspectorGraphSnapshotSchema,
  inspectorItemDetailSchema
} from "../index.ts";

describe("inspector contracts", () => {
  it("validates graph snapshot, dimension descriptors, and item detail projections", () => {
    const dimension = inspectorDimensionDescriptorSchema.parse({
      key: "supportCount",
      label: "Support Count",
      valueType: "numeric",
      min: 0,
      filterable: true,
      sortable: true
    });

    const factNode = inspectorGraphNodeSchema.parse({
      id: "fact.is_a.mug",
      kind: "fact",
      label: "is_a(mug, drinkware)",
      layer: "l1_global",
      evidenceGrade: "promoted",
      dimensions: {
        layer: "l1_global",
        evidenceGrade: "promoted",
        supportCount: 10
      },
      tags: ["taxonomy"]
    });

    const conceptNode = inspectorGraphNodeSchema.parse({
      id: "concept.drinkware",
      kind: "concept",
      label: "drinkware",
      layer: "l1_global",
      evidenceGrade: "promoted",
      dimensions: {
        layer: "l1_global",
        supportCount: 10
      }
    });

    const edge = inspectorGraphEdgeSchema.parse({
      id: "edge-1",
      sourceId: factNode.id,
      targetId: conceptNode.id,
      kind: "is_a",
      confidence: 0.7,
      layer: "l1_global"
    });

    const snapshot = inspectorGraphSnapshotSchema.parse({
      modelDigest: "a".repeat(64),
      generatedAtMs: 50_000,
      packIds: ["fluxiq.global-seed"],
      dimensions: [dimension],
      nodes: [factNode, conceptNode],
      edges: [edge],
      countsByKind: { fact: 1, concept: 1 },
      countsByLayer: { l1_global: 2 }
    });
    expect(snapshot.nodes).toHaveLength(2);
    expect(snapshot.edges).toHaveLength(1);
    expect(snapshot.edges[0]?.confidence).toBe(0.7);

    const detail = inspectorItemDetailSchema.parse({
      node: factNode,
      payload: {
        kind: "fact",
        fact: {
          id: factNode.id,
          predicate: "is_a",
          args: [
            { kind: "literal", value: "mug" },
            { kind: "literal", value: "drinkware" }
          ],
          layer: "l1_global",
          evidenceGrade: "promoted"
        }
      },
      incomingEdges: [],
      outgoingEdges: [edge],
      relatedProofTreeIds: ["proof-step-1"]
    });
    expect(detail.payload.kind).toBe("fact");
    expect(detail.outgoingEdges).toHaveLength(1);
  });
});
