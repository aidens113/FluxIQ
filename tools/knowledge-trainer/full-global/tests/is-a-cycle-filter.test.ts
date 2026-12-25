import { describe, expect, it } from "vitest";
import type { KnowledgeFact } from "../../../../packages/contracts/src/connections.ts";
import {
  CONCEPTNET_5_7_SOURCE,
  filterCyclicIsAFacts,
  INTERACTION_TAXONOMY_SOURCE,
  OEWN_2026_SOURCE,
  SCHEMA_ORG_FULL_SOURCE,
  VERBNET_3_4_SOURCE,
  WIKIDATA_PRACTICAL_SOURCE
} from "../index.ts";

function makeIsA(id: string, child: string, parent: string, source?: string): KnowledgeFact {
  return {
    id,
    predicate: "is_a",
    args: [
      { kind: "literal", value: child },
      { kind: "literal", value: parent }
    ],
    layer: "l1_global",
    evidenceGrade: "validated",
    ...(source !== undefined ? { source } : {})
  };
}

function makeFact(id: string, predicate: string, left: string, right: string, source?: string): KnowledgeFact {
  return {
    id,
    predicate,
    args: [
      { kind: "literal", value: left },
      { kind: "literal", value: right }
    ],
    layer: "l1_global",
    evidenceGrade: "validated",
    ...(source !== undefined ? { source } : {})
  };
}

/** Independent Kahn topological sort verifying that binary string `is_a` facts form a strict DAG. */
function assertStrictIsADag(facts: readonly KnowledgeFact[]): void {
  const inDegree = new Map<string, number>();
  const adj = new Map<string, string[]>();

  for (const fact of facts) {
    if (fact.predicate !== "is_a" || fact.args.length !== 2) continue;
    const a0 = fact.args[0];
    const a1 = fact.args[1];
    if (a0?.kind !== "literal" || typeof a0.value !== "string") continue;
    if (a1?.kind !== "literal" || typeof a1.value !== "string") continue;
    const child = a0.value;
    const parent = a1.value;
    expect(child).not.toBe(parent);
    if (!inDegree.has(child)) inDegree.set(child, 0);
    if (!inDegree.has(parent)) inDegree.set(parent, 0);
    const list = adj.get(child);
    if (list !== undefined) {
      list.push(parent);
    } else {
      adj.set(child, [parent]);
    }
    inDegree.set(parent, (inDegree.get(parent) ?? 0) + 1);
  }

  const queue: string[] = [];
  for (const [node, degree] of inDegree.entries()) {
    if (degree === 0) queue.push(node);
  }

  let visited = 0;
  let head = 0;
  while (head < queue.length) {
    const node = queue[head]!;
    head += 1;
    visited += 1;
    for (const next of adj.get(node) ?? []) {
      const nextDegree = (inDegree.get(next) ?? 0) - 1;
      inDegree.set(next, nextDegree);
      if (nextDegree === 0) queue.push(next);
    }
  }

  expect(visited).toBe(inDegree.size);
}

describe("is-a-cycle-filter", () => {
  it("breaks a simple 2-cycle deterministically by fact.id regardless of input order", () => {
    const edgeA = makeIsA("fact.001", "cup", "mug", OEWN_2026_SOURCE);
    const edgeB = makeIsA("fact.002", "mug", "cup", OEWN_2026_SOURCE);

    const forward = filterCyclicIsAFacts([edgeA, edgeB]);
    const reversed = filterCyclicIsAFacts([edgeB, edgeA]);

    expect(forward.stats).toEqual({
      totalIsAFacts: 2,
      selfLoopsRemoved: 0,
      cycleEdgesRemoved: 1,
      sccCountBefore: 1,
      largestSccBefore: 2,
      remainingCycles: 0
    });
    expect(forward.keptFacts.map((f) => f.id)).toEqual(["fact.001"]);
    expect(forward.quarantinedFacts.map((f) => f.id)).toEqual(["fact.002"]);

    expect(reversed.stats).toEqual(forward.stats);
    expect(reversed.keptFacts.map((f) => f.id)).toEqual(["fact.001"]);
    expect(reversed.quarantinedFacts.map((f) => f.id)).toEqual(["fact.002"]);
    assertStrictIsADag(forward.keptFacts);
  });

  it("breaks a 3-node cycle and overlapping figure-8 cycles without removing outside DAG edges", () => {
    const facts: KnowledgeFact[] = [
      makeIsA("e.root", "entry_node", "alpha", OEWN_2026_SOURCE),
      makeIsA("e.1", "alpha", "beta", OEWN_2026_SOURCE),
      makeIsA("e.2", "beta", "gamma", OEWN_2026_SOURCE),
      makeIsA("e.3", "gamma", "alpha", OEWN_2026_SOURCE),
      makeIsA("e.4", "beta", "delta", OEWN_2026_SOURCE),
      makeIsA("e.5", "delta", "epsilon", OEWN_2026_SOURCE),
      makeIsA("e.6", "epsilon", "beta", OEWN_2026_SOURCE),
      makeIsA("e.exit", "epsilon", "artifact", OEWN_2026_SOURCE)
    ];

    const result = filterCyclicIsAFacts(facts);

    expect(result.stats).toEqual({
      totalIsAFacts: 8,
      selfLoopsRemoved: 0,
      cycleEdgesRemoved: 2,
      sccCountBefore: 1,
      largestSccBefore: 5,
      remainingCycles: 0
    });
    // e.6 breaks beta-delta-epsilon first, leaving alpha-beta-gamma which breaks at e.3
    expect(result.quarantinedFacts.map((f) => f.id)).toEqual(["e.3", "e.6"]);
    expect(result.keptFacts.map((f) => f.id)).toEqual(["e.root", "e.1", "e.2", "e.4", "e.5", "e.exit"]);
    assertStrictIsADag(result.keptFacts);
  });

  it("removes self-loops while preserving unrelated facts and non-is_a predicates", () => {
    const facts: KnowledgeFact[] = [
      makeIsA("self.1", "entity", "entity", OEWN_2026_SOURCE),
      makeIsA("dag.1", "vessel", "entity", OEWN_2026_SOURCE),
      makeFact("part.1", "part_of", "entity", "entity", OEWN_2026_SOURCE),
      makeFact("neg.1", "available", "unavailable", "available", OEWN_2026_SOURCE)
    ];

    const result = filterCyclicIsAFacts(facts);

    expect(result.stats).toEqual({
      totalIsAFacts: 2,
      selfLoopsRemoved: 1,
      cycleEdgesRemoved: 0,
      sccCountBefore: 0,
      largestSccBefore: 0,
      remainingCycles: 0
    });
    expect(result.quarantinedFacts.map((f) => f.id)).toEqual(["self.1"]);
    expect(result.keptFacts.map((f) => f.id)).toEqual(["dag.1", "part.1", "neg.1"]);
    assertStrictIsADag(result.keptFacts);
  });

  it("preserves a diamond DAG intact with zero removals", () => {
    const facts: KnowledgeFact[] = [
      makeIsA("d.1", "mug", "cup", OEWN_2026_SOURCE),
      makeIsA("d.2", "mug", "ceramic_item", OEWN_2026_SOURCE),
      makeIsA("d.3", "cup", "vessel", OEWN_2026_SOURCE),
      makeIsA("d.4", "ceramic_item", "vessel", OEWN_2026_SOURCE),
      makeIsA("d.5", "vessel", "container", SCHEMA_ORG_FULL_SOURCE),
      makeIsA("d.6", "container", "entity", INTERACTION_TAXONOMY_SOURCE)
    ];

    const result = filterCyclicIsAFacts(facts);

    expect(result.stats).toEqual({
      totalIsAFacts: 6,
      selfLoopsRemoved: 0,
      cycleEdgesRemoved: 0,
      sccCountBefore: 0,
      largestSccBefore: 0,
      remainingCycles: 0
    });
    expect(result.quarantinedFacts).toEqual([]);
    expect(result.keptFacts).toEqual(facts);
    assertStrictIsADag(result.keptFacts);
  });

  it("prefers curated, Schema.org, and OEWN edges over noisier sources when breaking cycles", () => {
    const facts: KnowledgeFact[] = [
      // Cycle 1: OEWN vs ConceptNet -> ConceptNet edge must be quarantined even with earlier fact.id
      makeIsA("a.001", "vessel", "mug", CONCEPTNET_5_7_SOURCE),
      makeIsA("z.999", "mug", "vessel", OEWN_2026_SOURCE),
      // Cycle 2: Schema.org vs Wikidata -> Wikidata edge must be quarantined
      makeIsA("a.002", "thing", "product", WIKIDATA_PRACTICAL_SOURCE),
      makeIsA("z.998", "product", "thing", SCHEMA_ORG_FULL_SOURCE),
      // Cycle 3: Curated vs Schema.org -> Schema.org edge quarantined
      makeIsA("a.003", "control", "button", SCHEMA_ORG_FULL_SOURCE),
      makeIsA("z.997", "button", "control", INTERACTION_TAXONOMY_SOURCE),
      // Cycle 4: Corroborated ConceptNet|OEWN vs VerbNet -> VerbNet quarantined because corroborated edge has OEWN rank
      makeIsA("a.004", "action_b", "action_a", VERBNET_3_4_SOURCE),
      makeIsA("z.996", "action_a", "action_b", `${CONCEPTNET_5_7_SOURCE} | ${OEWN_2026_SOURCE}`),
      // Cycle 5: Equal custom source rank -> lexicographically later source removed first
      makeIsA("a.005", "node_y", "node_x", "custom-source-z"),
      makeIsA("z.995", "node_x", "node_y", "custom-source-a")
    ];

    const result = filterCyclicIsAFacts(facts);

    expect(result.stats).toEqual({
      totalIsAFacts: 10,
      selfLoopsRemoved: 0,
      cycleEdgesRemoved: 5,
      sccCountBefore: 5,
      largestSccBefore: 2,
      remainingCycles: 0
    });
    expect(result.quarantinedFacts.map((f) => f.id)).toEqual(["a.001", "a.002", "a.003", "a.004", "a.005"]);
    expect(result.keptFacts.map((f) => f.id)).toEqual(["z.999", "z.998", "z.997", "z.996", "z.995"]);
    assertStrictIsADag(result.keptFacts);
  });

  it("handles parallel edges inside an SCC without leaving a residual cycle", () => {
    const facts: KnowledgeFact[] = [
      makeIsA("p.1", "alpha", "beta", CONCEPTNET_5_7_SOURCE),
      makeIsA("p.2", "alpha", "beta", WIKIDATA_PRACTICAL_SOURCE),
      makeIsA("p.3", "beta", "alpha", INTERACTION_TAXONOMY_SOURCE)
    ];

    const result = filterCyclicIsAFacts(facts);

    expect(result.stats).toEqual({
      totalIsAFacts: 3,
      selfLoopsRemoved: 0,
      cycleEdgesRemoved: 2,
      sccCountBefore: 1,
      largestSccBefore: 2,
      remainingCycles: 0
    });
    expect(result.quarantinedFacts.map((f) => f.id)).toEqual(["p.1", "p.2"]);
    expect(result.keptFacts.map((f) => f.id)).toEqual(["p.3"]);
    assertStrictIsADag(result.keptFacts);
  });

  it("handles 100k-node chain and 50k-node giant cycle without stack overflow", () => {
    const chainLength = 100_000;
    const chainFacts: KnowledgeFact[] = [];
    for (let i = 0; i < chainLength; i += 1) {
      chainFacts.push(makeIsA(`chain.${String(i)}`, `n_${String(i)}`, `n_${String(i + 1)}`, OEWN_2026_SOURCE));
    }

    const chainResult = filterCyclicIsAFacts(chainFacts);
    expect(chainResult.stats).toEqual({
      totalIsAFacts: chainLength,
      selfLoopsRemoved: 0,
      cycleEdgesRemoved: 0,
      sccCountBefore: 0,
      largestSccBefore: 0,
      remainingCycles: 0
    });
    expect(chainResult.quarantinedFacts.length).toBe(0);

    const cycleLength = 50_000;
    const cycleFacts: KnowledgeFact[] = [];
    for (let i = 0; i < cycleLength - 1; i += 1) {
      cycleFacts.push(makeIsA(`ring.${String(i)}`, `c_${String(i)}`, `c_${String(i + 1)}`, OEWN_2026_SOURCE));
    }
    cycleFacts.push(
      makeIsA(`ring.back`, `c_${String(cycleLength - 1)}`, "c_0", CONCEPTNET_5_7_SOURCE)
    );

    const cycleResult = filterCyclicIsAFacts(cycleFacts);
    expect(cycleResult.stats).toEqual({
      totalIsAFacts: cycleLength,
      selfLoopsRemoved: 0,
      cycleEdgesRemoved: 1,
      sccCountBefore: 1,
      largestSccBefore: cycleLength,
      remainingCycles: 0
    });
    expect(cycleResult.quarantinedFacts.map((f) => f.id)).toEqual(["ring.back"]);
    expect(cycleResult.keptFacts.length).toBe(cycleLength - 1);
  });
});
