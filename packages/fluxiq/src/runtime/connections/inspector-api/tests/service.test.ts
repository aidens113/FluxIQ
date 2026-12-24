import { describe, expect, it } from "vitest";
import {
  contrastiveProofTreeSchema,
  inspectorGraphSnapshotSchema,
  inspectorItemDetailSchema
} from "@fluxiq/contracts/connections";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import {
  createConnectionsInspectorService,
  createDefaultConnectionsInspectorService
} from "../index.ts";

describe("ConnectionsInspectorService", () => {
  it("projects FLUXIQ_GLOBAL_MODEL_V0 with enriched degree and stratum dimensions", () => {
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0]);
    const service = createConnectionsInspectorService({ kb, generatedAtMs: 1234 });

    const snapshot = service.getGraphSnapshot();
    expect(snapshot.generatedAtMs).toBe(1234);
    expect(snapshot.packIds).toContain(FLUXIQ_GLOBAL_MODEL_V0.id);
    expect(snapshot.nodes.length).toBeGreaterThan(20);
    expect(snapshot.edges.length).toBeGreaterThan(20);

    const dimensionKeys = snapshot.dimensions.map((d) => d.key);
    expect(dimensionKeys).toContain("layer");
    expect(dimensionKeys).toContain("evidenceGrade");
    expect(dimensionKeys).toContain("stratum");
    expect(dimensionKeys).toContain("degree");

    for (const node of snapshot.nodes) {
      expect(typeof node.dimensions.degree).toBe("number");
    }
  });

  it("filters graph snapshots by layers, kinds, grades, search, edgeKinds, and numeric dimension ranges", () => {
    const service = createDefaultConnectionsInspectorService();
    const full = service.getGraphSnapshot();

    const byLayer = service.getGraphSnapshot({ layers: ["l2_environment"] });
    expect(byLayer.nodes.length).toBeGreaterThan(0);
    expect(byLayer.nodes.every((n) => n.layer === "l2_environment")).toBe(true);

    const byKind = service.getGraphSnapshot({ kinds: ["method_rule"] });
    expect(byKind.nodes.length).toBe(1);
    expect(byKind.nodes[0]?.kind).toBe("method_rule");

    const byGrade = service.getGraphSnapshot({ grades: ["needs_refinement"] });
    expect(byGrade.nodes.length).toBe(1);
    expect(byGrade.nodes[0]?.evidenceGrade).toBe("needs_refinement");

    const bySearch = service.getGraphSnapshot({ search: "drinkware" });
    expect(bySearch.nodes.length).toBeGreaterThan(0);
    expect(bySearch.nodes.length).toBeLessThan(full.nodes.length);

    const byStratum = service.getGraphSnapshot({
      dimensionRanges: { stratum: { min: 2, max: 2 } }
    });
    expect(byStratum.nodes.length).toBeGreaterThan(0);
    expect(byStratum.nodes.every((n) => n.kind === "fact_rule" && n.dimensions.stratum === 2)).toBe(true);

    const bySupport = service.getGraphSnapshot({
      dimensionRanges: { supportCount: { min: 10 } }
    });
    expect(bySupport.nodes.length).toBeGreaterThan(0);
    expect(bySupport.nodes.every((n) => Number(n.dimensions.supportCount) >= 10)).toBe(true);

    const byCounterexamples = service.getGraphSnapshot({
      dimensionRanges: { logicalCounterexampleCount: { min: 1 } }
    });
    expect(byCounterexamples.nodes.length).toBe(1);
    expect(byCounterexamples.nodes[0]?.id).toBe("l2_5.transition.direct-add-without-availability-guard");

    const byEdgeKind = service.getGraphSnapshot({ edgeKinds: ["is_a"] });
    expect(byEdgeKind.edges.length).toBeGreaterThan(0);
    expect(byEdgeKind.edges.every((edge) => edge.kind === "is_a")).toBe(true);

    // Every surviving edge must reference surviving nodes
    const keptIds = new Set(bySearch.nodes.map((n) => n.id));
    expect(bySearch.edges.every((edge) => keptIds.has(edge.sourceId) && keptIds.has(edge.targetId))).toBe(true);
  });

  it("returns item detail with related nodes, verification status, and proof occurrences", () => {
    const service = createDefaultConnectionsInspectorService();

    expect(service.getItemDetail("nonexistent.item.id")).toBeUndefined();

    const winnerDetail = service.getItemDetail("l2.transition.activate-add-to-cart");
    expect(winnerDetail).toBeDefined();
    expect(winnerDetail?.detail.node.kind).toBe("transition_rule");
    expect(winnerDetail?.detail.provenance?.supportCount).toBe(14);
    expect(winnerDetail?.proofOccurrences.some((occ) => occ.role === "winner")).toBe(true);
    expect(winnerDetail?.proofOccurrences.some((occ) => occ.role === "runner_up")).toBe(true);
    expect(winnerDetail?.verificationStatus.ok).toBe(true);
    expect(winnerDetail?.relatedNodes.length).toBeGreaterThan(0);

    // Bare concept name lookup works cleanly too
    const conceptDetail = service.getItemDetail("drinkware");
    expect(conceptDetail).toBeDefined();
    expect(conceptDetail?.detail.node.id).toBe("concept:drinkware");
    expect(
      (conceptDetail?.detail.incomingEdges.length ?? 0) +
        (conceptDetail?.detail.outgoingEdges.length ?? 0)
    ).toBeGreaterThan(0);
  });

  it("preloads a statically verified default model with all six node kinds and valid proof trees", () => {
    const service = createDefaultConnectionsInspectorService();
    const verification = service.getVerificationSummary();
    expect(verification.ok).toBe(true);

    const snapshot = service.getGraphSnapshot();
    expect(() => inspectorGraphSnapshotSchema.parse(snapshot)).not.toThrow();
    const kinds = new Set(snapshot.nodes.map((n) => n.kind));
    expect(kinds.has("concept")).toBe(true);
    expect(kinds.has("fact")).toBe(true);
    expect(kinds.has("lexicon")).toBe(true);
    expect(kinds.has("fact_rule")).toBe(true);
    expect(kinds.has("transition_rule")).toBe(true);
    expect(kinds.has("method_rule")).toBe(true);

    const proofTrees = service.listProofTrees();
    expect(proofTrees.length).toBeGreaterThanOrEqual(2);
    for (const tree of proofTrees) {
      expect(() => contrastiveProofTreeSchema.parse(tree)).not.toThrow();
      expect(tree.modelDigest).toBe(snapshot.modelDigest);
      if (tree.winner !== undefined) {
        const winnerItem = service.getItemDetail(tree.winner.ruleId);
        expect(winnerItem).toBeDefined();
        expect(() => inspectorItemDetailSchema.parse(winnerItem?.detail)).not.toThrow();
        expect(tree.winner.scoreBreakdown.contributions.length).toBeGreaterThanOrEqual(6);
      }
      for (const runnerUp of tree.runnerUps) {
        expect(service.getItemDetail(runnerUp.ruleId)).toBeDefined();
      }
    }
  });
});
