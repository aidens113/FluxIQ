import { describe, expect, it } from "vitest";
import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
import type { FactTerm, KnowledgeFact, KnowledgePack } from "@fluxiq/contracts/connections";
import {
  CLOSED_BINARY_RELATION_NAMES,
  PURE_COMPUTE_BUILTIN_PREDICATES,
  RELATIONAL_PREDICATE_NAMES,
  compileKnowledgeBase,
  getPredicateCompleteness,
  isAtomCompleteInManifest
} from "../index.ts";
import type { SliceManifest } from "../index.ts";

const lit = (value: string | number | boolean | null): FactTerm => ({ kind: "literal", value });

function fact(
  id: string,
  predicate: string,
  args: FactTerm[],
  truth?: "true" | "false" | "unknown"
): KnowledgeFact {
  return {
    id,
    predicate,
    args,
    layer: "l1_global",
    evidenceGrade: "validated",
    ...(truth !== undefined ? { truth } : {})
  };
}

function makePack(facts: readonly KnowledgeFact[]): KnowledgePack {
  const payload = {
    schemaVersion: "1.0.0" as const,
    id: "pack.l1.relation-closures-test",
    version: "1.0.0",
    name: "Relation Closures Test Pack",
    layer: "l1_global" as const,
    facts: [...facts],
    lexicon: [],
    rules: []
  };
  return { ...payload, digest: computeKnowledgePackDigest(payload) };
}

describe("RelationClosureIndex", () => {
  it("exposes all 14 canonical binary relations and 17 handled predicate names", () => {
    expect(CLOSED_BINARY_RELATION_NAMES.size).toBe(14);
    expect(RELATIONAL_PREDICATE_NAMES.size).toBe(17);
    expect(RELATIONAL_PREDICATE_NAMES.has("contains")).toBe(true);
    expect(RELATIONAL_PREDICATE_NAMES.has("follows")).toBe(true);
    expect(RELATIONAL_PREDICATE_NAMES.has("ancestor_of")).toBe(true);
  });

  it("canonicalizes inverse and sub-relation folds and ignores non-true facts", () => {
    const kb = compileKnowledgeBase([
      makePack([
        fact("f.contains.car.wheel", "contains", [lit("car"), lit("wheel")]),
        fact("f.part_of.wheel.vehicle", "part_of", [lit("wheel"), lit("vehicle")]),
        fact("f.part_of.car.garage.false", "part_of", [lit("car"), lit("garage")], "false"),
        fact("f.part_of.car.yard.unknown", "part_of", [lit("car"), lit("yard")], "unknown"),
        fact("f.follows.b.a", "follows", [lit("step_b"), lit("step_a")]),
        fact("f.precedes.b.c", "precedes", [lit("step_b"), lit("step_c")]),
        fact("f.antonym.hot.cold", "antonym_of", [lit("hot"), lit("cold")]),
        fact("f.opposite.on.off", "opposite_of", [lit("on"), lit("off")]),
        fact("f.requires.deploy.test", "requires", [lit("deploy"), lit("test")]),
        fact("f.depends.test.config", "depends_on", [lit("test"), lit("config")])
      ])
    ]);

    // contains(car, wheel) folds to part_of(wheel, car)
    expect([...kb.relations.directEdges("part_of", "wheel")].sort()).toEqual(["car", "vehicle"]);
    expect([...kb.relations.reverseEdges("part_of", "car")]).toEqual(["wheel"]);
    expect(kb.relations.directFactId("part_of", "wheel", "car")).toBe("f.contains.car.wheel");
    expect(kb.relations.directEdges("part_of", "car").has("garage")).toBe(false);
    expect(kb.relations.directEdges("part_of", "car").has("yard")).toBe(false);

    // follows(step_b, step_a) folds to precedes(step_a, step_b)
    expect([...kb.relations.reachableFrom("precedes", "step_a")].sort()).toEqual(["step_b", "step_c"]);
    expect([...kb.relations.reachingTo("precedes", "step_c")].sort()).toEqual(["step_a", "step_b"]);

    // antonym_of populates both antonym_of and opposite_of symmetrically
    expect(kb.relations.directEdges("antonym_of", "cold").has("hot")).toBe(true);
    expect(kb.relations.directEdges("opposite_of", "cold").has("hot")).toBe(true);
    expect(kb.relations.directEdges("opposite_of", "off").has("on")).toBe(true);
    expect(kb.relations.directEdges("antonym_of", "off").has("on")).toBe(false);

    // requires populates both requires and depends_on
    expect([...kb.relations.reachableFrom("requires", "deploy")]).toEqual(["test"]);
    expect([...kb.relations.reachableFrom("depends_on", "deploy")].sort()).toEqual(["config", "test"]);
  });

  it("handles cycles safely and respects shortest-path BFS maxDepth", () => {
    const kb = compileKnowledgeBase([
      makePack([
        fact("f.p.1", "part_of", [lit("a"), lit("b")]),
        fact("f.p.2", "part_of", [lit("b"), lit("c")]),
        fact("f.p.3", "part_of", [lit("c"), lit("d")]),
        fact("f.p.4", "part_of", [lit("c"), lit("a")]),
        fact("f.p.shortcut", "part_of", [lit("a"), lit("c")]),
        fact("f.p.self", "part_of", [lit("a"), lit("a")])
      ])
    ]);

    expect([...kb.relations.reachableFrom("part_of", "a")].sort()).toEqual(["b", "c", "d"]);
    expect(kb.relations.reachableFrom("part_of", "a").has("a")).toBe(false);
    // Shortest path a -> c -> d has depth 2 even though a -> b -> c is depth 2
    expect([...kb.relations.reachableFrom("part_of", "a", 2)].sort()).toEqual(["b", "c", "d"]);
    expect([...kb.relations.reachableFrom("part_of", "a", 1)].sort()).toEqual(["b", "c"]);
    expect(kb.relations.reachableFrom("part_of", "a", 0).size).toBe(0);
  });

  it("computes reflexive equivalence classes and inherited disjointness along is_a and subset_of", () => {
    const kb = compileKnowledgeBase([
      makePack([
        fact("f.eq.1", "equivalent_to", [lit("x"), lit("y")]),
        fact("f.eq.2", "equivalent_to", [lit("y"), lit("z")]),
        fact("f.isa.1", "is_a", [lit("mug"), lit("drinkware")]),
        fact("f.isa.2", "is_a", [lit("sedan"), lit("vehicle")]),
        fact("f.sub.1", "subset_of", [lit("acid_sub"), lit("acid")]),
        fact("f.sub.2", "subset_of", [lit("alkali_sub"), lit("base_alkali")]),
        fact("f.sub.3", "subset_of", [lit("drinkware"), lit("goods")]),
        fact("f.disj.1", "disjoint_with", [lit("vehicle"), lit("goods")]),
        fact("f.disj.2", "disjoint_with", [lit("acid"), lit("base_alkali")])
      ])
    ]);

    expect([...kb.relations.equivalenceClassOf("solo")]).toEqual(["solo"]);
    expect([...kb.relations.equivalenceClassOf("z")].sort()).toEqual(["x", "y", "z"]);
    expect(kb.relations.reachableFrom("subset_of", "solo").has("solo")).toBe(true);
    expect(kb.relations.areDisjoint("mug", "mug")).toEqual({ disjoint: false });
    expect(kb.relations.areDisjoint("mug", "sedan")).toEqual({
      disjoint: true,
      witness: ["goods", "vehicle"]
    });
    expect(kb.relations.areDisjoint("acid_sub", "alkali_sub")).toEqual({
      disjoint: true,
      witness: ["acid", "base_alkali"]
    });
  });

  it("closes enables along causes* · enables+ and prevents along causes* · prevents · requires^-1* without chaining prevents", () => {
    const kb = compileKnowledgeBase([
      makePack([
        fact("f.c.1", "causes", [lit("expired_key"), lit("auth_error")]),
        fact("f.e.1", "enables", [lit("auth_error"), lit("blocked_banner")]),
        fact("f.e.2", "enables", [lit("blocked_banner"), lit("alert_state")]),
        fact("f.c.2", "causes", [lit("alert_state"), lit("log_entry")]),
        fact("f.c.3", "causes", [lit("bad_token"), lit("syntax_error")]),
        fact("f.pr.1", "prevents", [lit("syntax_error"), lit("compile")]),
        fact("f.pr.2", "prevents", [lit("compile"), lit("bug_shipped")]),
        fact("f.req.1", "requires", [lit("test_run"), lit("compile")]),
        fact("f.req.2", "requires", [lit("deploy"), lit("test_run")])
      ])
    ]);

    // causes* · enables+ (must NOT continue into trailing causes edge to log_entry)
    expect([...kb.relations.reachableFrom("enables", "expired_key")].sort()).toEqual([
      "alert_state",
      "blocked_banner"
    ]);
    expect([...kb.relations.reachingTo("enables", "alert_state")].sort()).toEqual([
      "auth_error",
      "blocked_banner",
      "expired_key"
    ]);
    // causes* · prevents · (requires^-1)* (must NOT chain prevents -> bug_shipped)
    expect([...kb.relations.reachableFrom("prevents", "bad_token")].sort()).toEqual([
      "compile",
      "deploy",
      "test_run"
    ]);
    expect(kb.relations.reachableFrom("prevents", "bad_token").has("bug_shipped")).toBe(false);
    expect([...kb.relations.reachingTo("prevents", "deploy")].sort()).toEqual([
      "bad_token",
      "syntax_error"
    ]);
  });

  it("closes member_of upward along subset_of and respects maxDepth", () => {
    const kb = compileKnowledgeBase([
      makePack([
        fact("f.m.1", "member_of", [lit("item_1"), lit("mugs")]),
        fact("f.s.1", "subset_of", [lit("mugs"), lit("drinkware")]),
        fact("f.s.2", "subset_of", [lit("drinkware"), lit("catalog")])
      ])
    ]);

    expect([...kb.relations.reachableFrom("member_of", "item_1")].sort()).toEqual([
      "catalog",
      "drinkware",
      "mugs"
    ]);
    expect([...kb.relations.reachableFrom("member_of", "item_1", 1)]).toEqual(["mugs"]);
    expect([...kb.relations.reachableFrom("member_of", "item_1", 2)].sort()).toEqual([
      "drinkware",
      "mugs"
    ]);
    expect([...kb.relations.reachingTo("member_of", "catalog")]).toEqual(["item_1"]);
    expect(kb.relations.reachingTo("member_of", "catalog", 2).size).toBe(0);
  });

  it("treats all 5 pure computational built-ins as unconditionally complete in slice manifests", () => {
    const manifest: SliceManifest = {
      retrievalPolicyVersion: "fluxiq.kb-slice.v1",
      mountedLayerDigests: [],
      workspaceEpoch: 1,
      sliceDigest: "0".repeat(64),
      completePredicates: [],
      completeBoundKeys: new Map(),
      truncatedPredicates: ["math_eval", "unit_convert", "temporal_rel", "spatial_distance", "format_valid", "related_to"],
      budgetUsed: { facts: 0, lexicon: 0, rules: 0, activationHops: 0 }
    };

    expect(PURE_COMPUTE_BUILTIN_PREDICATES.size).toBe(5);
    for (const pred of PURE_COMPUTE_BUILTIN_PREDICATES) {
      expect(getPredicateCompleteness(manifest, pred)).toBe("complete");
      expect(isAtomCompleteInManifest(manifest, { predicate: pred, args: [lit("x")] })).toBe(true);
    }
    expect(getPredicateCompleteness(manifest, "related_to")).toBe("truncated");
    expect(isAtomCompleteInManifest(manifest, { predicate: "related_to", args: [lit("x")] })).toBe(false);
  });
});
