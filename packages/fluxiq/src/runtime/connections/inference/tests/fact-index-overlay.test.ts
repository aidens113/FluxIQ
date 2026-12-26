import { performance } from "node:perf_hooks";
import { describe, expect, it, vi } from "vitest";
import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
import type { FactAtom, FactTerm, KnowledgeFact, KnowledgePack } from "@fluxiq/contracts/connections";
import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { SHARED_BENCHMARK_ENVIRONMENT } from "../../benchmarks/index.ts";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";
import { createFactIndex } from "../index.ts";

function lit(value: string | number | boolean | null): FactTerm {
  return { kind: "literal", value };
}

function v(name: string): FactTerm {
  return { kind: "variable", name };
}

function atom(predicate: string, ...args: FactTerm[]): FactAtom {
  return { predicate, args };
}

function makeExtraFact(id: string, predicate: string, args: readonly FactTerm[]): KnowledgeFact {
  return {
    id,
    predicate,
    args: [...args],
    truth: "true",
    layer: "l3_task",
    evidenceGrade: "observed_fact"
  };
}

function buildDenseFixture(rowCount: number) {
  const nodes: EnvironmentNode[] = [];
  for (let i = 0; i < rowCount; i += 1) {
    nodes.push({
      ref: `row-${i}`,
      attributes: { role: "record_row", label: `Record ${i}` },
      actions: ["activate"]
    });
  }
  const view: EnvironmentView = { settled: true, nodes };
  const emptyPackBase = {
    schemaVersion: "1.0.0" as const,
    id: "test.fact_index_overlay",
    name: "test.fact_index_overlay",
    version: "1.0.0",
    layer: "l2_environment" as const,
    environmentId: SHARED_BENCHMARK_ENVIRONMENT.id,
    facts: [] as KnowledgeFact[],
    lexicon: [],
    rules: []
  };
  const pack: KnowledgePack = {
    ...emptyPackBase,
    digest: computeKnowledgePackDigest(emptyPackBase)
  };
  const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, pack], SHARED_BENCHMARK_ENVIRONMENT);
  const workingMemory = ingestEnvironmentView({
    environment: SHARED_BENCHMARK_ENVIRONMENT,
    view,
    lexicon: kb.lexicon,
    viewSequence: 0,
    observedAtMs: 1_000
  });
  return { kb, workingMemory };
}

describe("FactIndex donor borrowing and zero-copy overlay with extraFacts", () => {
  it("borrows untouched predicates and overlays predicates present in extraByPredicate without rebuilding base observations", () => {
    const { kb, workingMemory } = buildDenseFixture(1_000);

    // Populate base donor index (extraFacts = []).
    const baseIndex = createFactIndex(kb, workingMemory, []);
    expect(baseIndex.lookupCandidates(atom("node_attr", v("n"), lit("role"), lit("record_row")))).toHaveLength(1_000);
    expect(baseIndex.lookupCandidates(atom("offers_action", v("n"), lit("activate")))).toHaveLength(1_000);

    // Spy on observationsByPredicate.get AND array iterators so any rebuild is caught.
    const obsGetSpy = vi.spyOn(workingMemory.observationsByPredicate, "get");
    const offersArr = workingMemory.observationsByPredicate.get("offers_action")!;
    const nodeAttrArr = workingMemory.observationsByPredicate.get("node_attr")!;
    obsGetSpy.mockClear();
    const offersIterSpy = vi.spyOn(offersArr, Symbol.iterator);
    const nodeAttrIterSpy = vi.spyOn(nodeAttrArr, Symbol.iterator);

    const extraNodeAttr = makeExtraFact(
      "extra.node_attr.custom",
      "node_attr",
      [{ kind: "nodeId", nodeId: "synthetic_extra_node" }, lit("role"), lit("overlay_role")]
    );
    const extraGoalFact = makeExtraFact("extra.goal.1", "active_goal_kind", [lit("extract_data")]);

    // Overlay index adds 1 extra fact on `node_attr` and 1 on `active_goal_kind`, leaving `offers_action` untouched.
    const overlayIndex = createFactIndex(kb, workingMemory, [extraNodeAttr, extraGoalFact]);

    const started = performance.now();
    const overlayRows = overlayIndex.lookupCandidates(atom("node_attr", v("n"), lit("role"), lit("overlay_role")));
    const baseRows = overlayIndex.lookupCandidates(atom("node_attr", v("n"), lit("role"), lit("record_row")));
    const offers = overlayIndex.lookupCandidates(atom("offers_action", v("n"), lit("activate")));
    const goalHits = overlayIndex.lookupCandidates(atom("active_goal_kind", lit("extract_data")));
    const elapsedMs = performance.now() - started;

    expect(overlayRows).toHaveLength(1);
    expect(overlayRows[0]?.id).toBe("extra.node_attr.custom");
    expect(baseRows).toHaveLength(1_000);
    expect(offers).toHaveLength(1_000);
    expect(goalHits).toHaveLength(1);
    expect(elapsedMs).toBeLessThan(50);

    // Zero rebuilds: neither `offers_action` nor `node_attr` observation arrays were iterated.
    expect(offersIterSpy).not.toHaveBeenCalled();
    expect(nodeAttrIterSpy).not.toHaveBeenCalled();
    expect(obsGetSpy.mock.calls.map(([predicate]) => predicate)).not.toContain("offers_action");

    // Base donor remains unpolluted by overlay extra facts.
    expect(baseIndex.lookupCandidates(atom("node_attr", v("n"), lit("role"), lit("overlay_role")))).toHaveLength(0);
    expect(baseIndex.lookupCandidates(atom("active_goal_kind", lit("extract_data")))).toHaveLength(0);

    // Cardinality estimate accounts for both donor base and overlay delta.
    const card = overlayIndex.estimateCardinality(atom("node_attr", v("n"), v("k"), v("val")), new Set());
    expect(card.count).toBe(2_001);
  });

  it("isolates dirty donor predicates while still borrowing clean predicates from an extraFacts donor", () => {
    const { kb, workingMemory } = buildDenseFixture(200);
    const first = createFactIndex(kb, workingMemory, [
      makeExtraFact("e1", "ephemeral_flag", [lit("first")])
    ]);
    expect(first.lookupCandidates(atom("offers_action", v("n"), lit("activate")))).toHaveLength(200);
    expect(first.lookupCandidates(atom("ephemeral_flag", lit("first")))).toHaveLength(1);

    const obsGetSpy = vi.spyOn(workingMemory.observationsByPredicate, "get");
    const second = createFactIndex(kb, workingMemory, [
      makeExtraFact("e2", "ephemeral_flag", [lit("second")])
    ]);

    expect(second.lookupCandidates(atom("offers_action", v("n"), lit("activate")))).toHaveLength(200);
    expect(second.lookupCandidates(atom("ephemeral_flag", lit("first")))).toHaveLength(0);
    expect(second.lookupCandidates(atom("ephemeral_flag", lit("second")))).toHaveLength(1);
    expect(obsGetSpy.mock.calls.map(([predicate]) => predicate)).not.toContain("offers_action");
  });
});
