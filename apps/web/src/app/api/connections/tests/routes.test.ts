import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { GET as getGraph } from "../graph/route";
import { GET as getItem } from "../items/[itemId]/route";
import { GET as getNeighborhood } from "../neighborhood/route";
import { GET as getProofs } from "../proofs/route";
import { GET as getSearch } from "../search/route";

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const GLOBAL_FXKM_PATH = resolve(THIS_DIR, "../../../../../../../.fluxiq/models/global-model.fxkm");

describe("connections read-only API routes", () => {
  it("GET /api/connections/graph?source=memory returns filtered bundled InspectorGraphSnapshot JSON", async () => {
    const response = await getGraph(
      new Request("http://localhost/api/connections/graph?source=memory&layer=l2_environment&kind=transition_rule")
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

  it("GET /api/connections/items/[itemId] returns bundled detail or 404 for unknown IDs", async () => {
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

  it("GET /api/connections/neighborhood validates focusId", async () => {
    const missingFocus = await getNeighborhood(new Request("http://localhost/api/connections/neighborhood?depth=1"));
    expect(missingFocus.status).toBe(400);
  });

  it("GET /api/connections/search returns empty truncation metadata for empty query", async () => {
    const empty = await getSearch(new Request("http://localhost/api/connections/search?q="));
    expect(empty.status).toBe(200);
    const body = (await empty.json()) as {
      items: unknown[];
      totalCount: number;
      totalCountEstimate: number;
      isTruncated: boolean;
    };
    expect(body).toEqual({
      items: [],
      totalCount: 0,
      totalCountEstimate: 0,
      isTruncated: false
    });
  });

  it("GET /api/connections/proofs returns recorded ContrastiveProofTree[] JSON", async () => {
    const response = getProofs();
    expect(response.status).toBe(200);
    const body = (await response.json()) as { proofTrees: Array<{ id: string }> };
    expect(body.proofTrees.length).toBeGreaterThanOrEqual(2);
  });

  it("serves live .fluxiq/models/global-model.fxkm across graph, search, neighborhood, and typed-ID items within latency budgets", async () => {
    if (!existsSync(GLOBAL_FXKM_PATH)) {
      console.info("live route test skipped: .fluxiq/models/global-model.fxkm not present");
      return;
    }

    // Warm the singleton mmap handle and OS page cache once before timing warm route latencies.
    const warmup = await getGraph(new Request("http://localhost/api/connections/graph"));
    expect(warmup.status).toBe(200);
    const searchQueries = ["checkout", "currency", "oxygen", "semver", "ing"] as const;
    const coldSearchTimingsMs: Record<string, number> = {};
    for (const q of searchQueries) {
      const coldStart = performance.now();
      const warmupSearch = await getSearch(new Request(`http://localhost/api/connections/search?q=${encodeURIComponent(q)}`));
      coldSearchTimingsMs[q] = Number((performance.now() - coldStart).toFixed(3));
      expect(warmupSearch.status).toBe(200);
    }

    const graphStart = performance.now();
    const graphRes = await getGraph(new Request("http://localhost/api/connections/graph"));
    const graphMs = performance.now() - graphStart;
    expect(graphRes.status).toBe(200);
    const graphBody = (await graphRes.json()) as {
      nodes: unknown[];
      edges: unknown[];
      stats: { totalFacts: number; totalLexicon: number; totalRules: number };
    };
    expect(graphBody.nodes.length).toBeGreaterThan(0);
    expect(graphBody.edges.length).toBeGreaterThan(0);
    expect(graphBody.stats.totalFacts).toBeGreaterThanOrEqual(204_510);
    expect(graphBody.stats.totalLexicon).toBeGreaterThanOrEqual(112_867);
    expect(graphBody.stats.totalRules).toBeGreaterThanOrEqual(85);
    expect(graphMs).toBeLessThan(10);

    const searchTimings: Record<string, { ms: number; hits: number; est?: number; truncated?: boolean; mode?: string }> = {};
    for (const q of searchQueries) {
      const start = performance.now();
      const res = await getSearch(new Request(`http://localhost/api/connections/search?q=${encodeURIComponent(q)}`));
      const elapsedMs = performance.now() - start;
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        items: Array<{ id: string; label: string }>;
        totalCountEstimate?: number;
        isTruncated?: boolean;
        mode?: string;
      };
      expect(body.items.length, `search '${q}' should return hits`).toBeGreaterThan(0);
      expect(elapsedMs, `search '${q}' should finish in <5ms`).toBeLessThan(5);
      searchTimings[q] = {
        ms: Number(elapsedMs.toFixed(3)),
        hits: body.items.length,
        ...(body.totalCountEstimate !== undefined ? { est: body.totalCountEstimate } : {}),
        ...(body.isTruncated !== undefined ? { truncated: body.isTruncated } : {}),
        ...(body.mode !== undefined ? { mode: body.mode } : {})
      };
    }

    const hoodStart = performance.now();
    const hoodRes = await getNeighborhood(
      new Request("http://localhost/api/connections/neighborhood?focusId=concept%3Aproduct&depth=1")
    );
    const hoodMs = performance.now() - hoodStart;
    expect(hoodRes.status).toBe(200);
    const hoodBody = (await hoodRes.json()) as { nodes: Array<{ id: string }>; edges: unknown[] };
    expect(hoodBody.nodes.some((node) => node.id === "concept:product")).toBe(true);
    expect(hoodBody.edges.length).toBeGreaterThan(0);
    expect(hoodMs).toBeLessThan(5);

    const itemTimings: Record<string, { ms: number; kind: string }> = {};
    for (const typedId of ["concept:product", "l1:f:0", "l1:l:0", "l1:r:0"]) {
      const encoded = encodeURIComponent(typedId);
      const start = performance.now();
      const res = await getItem(
        new Request(`http://localhost/api/connections/items/${encoded}`),
        { params: Promise.resolve({ itemId: encoded }) }
      );
      const elapsedMs = performance.now() - start;
      expect(res.status, `item '${typedId}' should return 200`).toBe(200);
      const body = (await res.json()) as {
        detail: {
          node: { id: string; kind: string };
          payload: {
            kind: string;
            fact?: { source?: string; license?: string };
            entry?: { source?: string; license?: string };
          };
          provenance?: { supportCount: number };
        };
      };
      expect(body.detail.node.id).toBe(typedId);
      if (typedId === "l1:f:0") {
        expect(body.detail.payload.kind).toBe("fact");
        expect(body.detail.payload.fact?.source).toBeTruthy();
        expect(body.detail.payload.fact?.license).toBeTruthy();
      } else if (typedId === "l1:l:0") {
        expect(body.detail.payload.kind).toBe("lexicon");
        expect(body.detail.payload.entry?.source).toBeTruthy();
        expect(body.detail.payload.entry?.license).toBeTruthy();
      } else if (typedId === "l1:r:0") {
        expect(body.detail.provenance?.supportCount).toBeGreaterThanOrEqual(1);
      }
      itemTimings[typedId] = { ms: Number(elapsedMs.toFixed(3)), kind: body.detail.node.kind };
    }

    console.info(
      JSON.stringify({
        bench: "web-api-routes-live-fxkm",
        coldSearchTimingsMs,
        graphMs: Number(graphMs.toFixed(3)),
        graphNodes: graphBody.nodes.length,
        graphEdges: graphBody.edges.length,
        stats: graphBody.stats,
        searchTimings,
        hoodMs: Number(hoodMs.toFixed(3)),
        hoodNodes: hoodBody.nodes.length,
        hoodEdges: hoodBody.edges.length,
        itemTimings
      })
    );
  });
});
