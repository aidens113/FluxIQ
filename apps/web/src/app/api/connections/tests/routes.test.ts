import { describe, expect, it } from "vitest";
import { GET as getGraph } from "../graph/route";
import { GET as getItem } from "../items/[itemId]/route";
import { GET as getProofs } from "../proofs/route";

describe("connections read-only API routes", () => {
  it("GET /api/connections/graph returns filtered InspectorGraphSnapshot JSON", async () => {
    const response = getGraph(
      new Request("http://localhost/api/connections/graph?layer=l2_environment&kind=transition_rule")
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      nodes: Array<{ id: string; layer: string; kind: string }>;
      edges: unknown[];
      modelDigest: string;
    };
    expect(body.modelDigest.length).toBeGreaterThan(0);
    expect(body.nodes.length).toBeGreaterThan(0);
    expect(body.nodes.every((node) => node.layer === "l2_environment" && node.kind === "transition_rule")).toBe(true);
  });

  it("GET /api/connections/items/[itemId] returns item detail or 404 for unknown IDs", async () => {
    const okResponse = await getItem(
      new Request("http://localhost/api/connections/items/concept%3Adrinkware"),
      { params: Promise.resolve({ itemId: "concept%3Adrinkware" }) }
    );
    expect(okResponse.status).toBe(200);
    const detailBody = (await okResponse.json()) as {
      detail: { node: { id: string; kind: string } };
      proofOccurrences: unknown[];
    };
    expect(detailBody.detail.node.id).toBe("concept:drinkware");
    expect(detailBody.detail.node.kind).toBe("concept");
    expect(Array.isArray(detailBody.proofOccurrences)).toBe(true);

    const missingResponse = await getItem(
      new Request("http://localhost/api/connections/items/does-not-exist"),
      { params: Promise.resolve({ itemId: "does-not-exist" }) }
    );
    expect(missingResponse.status).toBe(404);
  });

  it("GET /api/connections/proofs returns recorded ContrastiveProofTree[] JSON", async () => {
    const response = getProofs();
    expect(response.status).toBe(200);
    const body = (await response.json()) as { proofTrees: Array<{ id: string }> };
    expect(body.proofTrees.length).toBeGreaterThanOrEqual(2);
  });
});
