import { describe, expect, it } from "vitest";
import { symbolicObservationSchema, viewStateDiffSchema } from "../index.ts";

describe("observations contracts", () => {
  it("parses transient SymbolicObservation records", () => {
    const observation = symbolicObservationSchema.parse({
      id: "obs-step1-price-n42",
      predicate: "parsed_price",
      args: [
        { kind: "nodeId", nodeId: "n42" },
        { kind: "literal", value: 12.5 },
        { kind: "literal", value: "USD" }
      ],
      truth: "true",
      stepIndex: 1,
      observedAtMs: 1000,
      nodeId: "n42",
      evidenceGrade: "observed_fact",
      matchStrength: 1,
      source: "value_grounder"
    });
    expect(observation.args).toHaveLength(3);
    expect(observation.truth).toBe("true");
  });

  it("parses ViewStateDiff with all structural diff dimensions", () => {
    const diff = viewStateDiffSchema.parse({
      beforeSnapshotId: "snap-1",
      afterSnapshotId: "snap-2",
      nodesAdded: ["n99"],
      nodesRemoved: ["n12"],
      attrsChanged: [
        { nodeId: "n42", attribute: "selected", previousValue: false, nextValue: true }
      ],
      contextChanged: [
        { field: "activeScreen", previousValue: "catalog", nextValue: "cart" }
      ],
      dataReturned: { cartCount: 1 },
      actionId: "activate",
      targetNodeId: "n42",
      recordedAtMs: 2500
    });
    expect(diff.nodesAdded).toEqual(["n99"]);
    expect(diff.attrsChanged).toHaveLength(1);
    expect(diff.contextChanged[0]?.nextValue).toBe("cart");
  });
});
