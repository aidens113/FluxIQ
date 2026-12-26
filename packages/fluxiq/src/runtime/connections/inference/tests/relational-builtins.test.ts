import { describe, expect, it } from "vitest";
import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
import type {
  FactAtom,
  FactRule,
  FactTerm,
  KnowledgeFact,
  KnowledgePack,
  SymbolicObservation
} from "@fluxiq/contracts/connections";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import type { WorkingMemoryNodeSnapshot, WorkingMemoryState } from "../../working-memory/index.ts";
import { runStratifiedInference } from "../forward-chain.ts";
import { resolveDisjointExclusionForIsA, resolveRelationalBuiltin } from "../relational-builtins.ts";
import type { DerivedFact, UnificationContext } from "../types.ts";

const lit = (value: string | number | boolean | null): FactTerm => ({ kind: "literal", value });
const node = (nodeId: string): FactTerm => ({ kind: "nodeId", nodeId });
const v = (name: string): FactTerm => ({ kind: "variable", name });
const atom = (predicate: string, ...args: FactTerm[]): FactAtom => ({ predicate, args });

function kbFact(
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
    id: "pack.l1.relational-builtins-test",
    version: "1.0.0",
    name: "Relational Builtins Test Pack",
    layer: "l1_global" as const,
    facts: [...facts],
    lexicon: [],
    rules: []
  };
  return { ...payload, digest: computeKnowledgePackDigest(payload) };
}

function makeWorkingMemory(observations: readonly SymbolicObservation[] = []): WorkingMemoryState {
  const byPred = new Map<string, SymbolicObservation[]>();
  const byNode = new Map<string, SymbolicObservation[]>();
  for (const obs of observations) {
    const list = byPred.get(obs.predicate);
    if (list !== undefined) list.push(obs);
    else byPred.set(obs.predicate, [obs]);
    for (const arg of obs.args) {
      if (arg.kind === "nodeId") {
        const nl = byNode.get(arg.nodeId);
        if (nl !== undefined) nl.push(obs);
        else byNode.set(arg.nodeId, [obs]);
      }
    }
  }
  return {
    snapshotId: "snap_test",
    environmentId: "env_test",
    stepIndex: 0,
    observedAtMs: 0,
    settled: true,
    context: {},
    nodes: new Map(),
    rootNodeIds: [],
    observations,
    observationsByPredicate: byPred,
    observationsByNodeId: byNode,
    stateSignature: "sig_test",
    resolveRef: () => undefined
  };
}

function makeContext(
  kb: ReturnType<typeof compileKnowledgeBase>,
  options?: {
    readonly observations?: readonly SymbolicObservation[];
    readonly extraFacts?: readonly KnowledgeFact[];
    readonly derivedFacts?: readonly DerivedFact[];
    readonly workingMemory?: WorkingMemoryState;
  }
): UnificationContext {
  const derivedFacts = options?.derivedFacts ?? [];
  const derivedByPred = new Map<string, DerivedFact[]>();
  for (const df of derivedFacts) {
    const list = derivedByPred.get(df.predicate);
    if (list !== undefined) list.push(df);
    else derivedByPred.set(df.predicate, [df]);
  }
  return {
    kb,
    workingMemory: options?.workingMemory ?? makeWorkingMemory(options?.observations ?? []),
    derivedFacts,
    derivedFactsByPredicate: derivedByPred,
    extraFacts: options?.extraFacts ?? [],
    inputBindings: {}
  };
}

describe("resolveRelationalBuiltin & resolveDisjointExclusionForIsA", () => {
  it("handles part_of/contains, inside, and precedes/follows with K3 anti-symmetry, irreflexivity, and cycle conflicts", () => {
    const kb = compileKnowledgeBase([
      makePack([
        kbFact("f.c1", "contains", [lit("chassis"), lit("bolt")]),
        kbFact("f.p1", "part_of", [lit("chassis"), lit("car")]),
        kbFact("f.p2", "part_of", [lit("cyc_a"), lit("cyc_b")]),
        kbFact("f.p3", "part_of", [lit("cyc_b"), lit("cyc_a")]),
        kbFact("f.in1", "inside", [lit("key"), lit("box")]),
        kbFact("f.in2", "inside", [lit("box"), lit("vault")]),
        kbFact("f.pr1", "precedes", [lit("draft"), lit("review")]),
        kbFact("f.fl1", "follows", [lit("publish"), lit("review")]),
        kbFact("f.pf", "part_of", [lit("leaf"), lit("stone")], "false")
      ])
    ]);
    const ctx = makeContext(kb);

    // part_of / contains
    expect(resolveRelationalBuiltin(atom("part_of", lit("bolt"), lit("car")), ctx).map((r) => r.truth)).toEqual(["true"]);
    expect(resolveRelationalBuiltin(atom("contains", lit("car"), lit("bolt")), ctx).map((r) => r.truth)).toEqual(["true"]);
    expect(resolveRelationalBuiltin(atom("part_of", lit("car"), lit("bolt")), ctx).map((r) => r.truth)).toEqual(["false"]);
    expect(resolveRelationalBuiltin(atom("part_of", lit("car"), lit("car")), ctx).map((r) => r.truth)).toEqual(["false"]);
    // explicit false on part_of propagates to inverse contains
    expect(resolveRelationalBuiltin(atom("contains", lit("stone"), lit("leaf")), ctx).map((r) => r.truth)).toEqual(["false"]);
    // cycle conflict -> unknown ([])
    expect(resolveRelationalBuiltin(atom("part_of", lit("cyc_a"), lit("cyc_b")), ctx)).toEqual([]);
    // (g, v) and (v, g)
    expect(
      resolveRelationalBuiltin(atom("part_of", lit("bolt"), v("x")), ctx).map((r) => r.atom.args[1])
    ).toEqual([lit("car"), lit("chassis")]);
    expect(
      resolveRelationalBuiltin(atom("contains", v("x"), lit("bolt")), ctx).map((r) => r.atom.args[0])
    ).toEqual([lit("car"), lit("chassis")]);

    // inside
    expect(resolveRelationalBuiltin(atom("inside", lit("key"), lit("vault")), ctx).map((r) => r.truth)).toEqual(["true"]);
    expect(resolveRelationalBuiltin(atom("inside", lit("vault"), lit("key")), ctx).map((r) => r.truth)).toEqual(["false"]);

    // precedes / follows
    expect(resolveRelationalBuiltin(atom("precedes", lit("draft"), lit("publish")), ctx).map((r) => r.truth)).toEqual(["true"]);
    expect(resolveRelationalBuiltin(atom("follows", lit("publish"), lit("draft")), ctx).map((r) => r.truth)).toEqual(["true"]);
    expect(resolveRelationalBuiltin(atom("precedes", lit("publish"), lit("draft")), ctx).map((r) => r.truth)).toEqual(["false"]);
  });

  it("handles equivalent_to, disjoint_with, opposite_of/antonym_of, and K3 mutual exclusion on is_a", () => {
    const kb = compileKnowledgeBase([
      makePack([
        kbFact("f.eq1", "equivalent_to", [lit("syn_a"), lit("syn_b")]),
        kbFact("f.eq2", "equivalent_to", [lit("syn_b"), lit("syn_c")]),
        kbFact("f.isa1", "is_a", [lit("mug"), lit("drinkware")]),
        kbFact("f.isa2", "is_a", [lit("sedan"), lit("vehicle")]),
        kbFact("f.disj1", "disjoint_with", [lit("drinkware"), lit("vehicle")]),
        kbFact("f.disj2", "disjoint_with", [lit("idempotent_op"), lit("non_idempotent_op")]),
        kbFact("f.isa3", "is_a", [lit("deploy"), lit("non_idempotent_op")]),
        kbFact("f.ant1", "antonym_of", [lit("open"), lit("close")]),
        kbFact("f.opp1", "opposite_of", [lit("accept"), lit("reject")]),
        // noisy contradiction between equivalent_to and opposite_of
        kbFact("f.eq.bad", "equivalent_to", [lit("clash_a"), lit("clash_b")]),
        kbFact("f.opp.bad", "opposite_of", [lit("clash_a"), lit("clash_b")])
      ])
    ]);
    const ctx = makeContext(kb);

    // equivalent_to
    expect(resolveRelationalBuiltin(atom("equivalent_to", lit("solo"), lit("solo")), ctx).map((r) => r.truth)).toEqual(["true"]);
    expect(resolveRelationalBuiltin(atom("equivalent_to", lit("syn_a"), lit("syn_c")), ctx).map((r) => r.truth)).toEqual(["true"]);
    expect(resolveRelationalBuiltin(atom("equivalent_to", lit("mug"), lit("sedan")), ctx).map((r) => r.truth)).toEqual(["false"]);
    expect(resolveRelationalBuiltin(atom("equivalent_to", lit("open"), lit("close")), ctx).map((r) => r.truth)).toEqual(["false"]);
    expect(resolveRelationalBuiltin(atom("equivalent_to", lit("clash_a"), lit("clash_b")), ctx)).toEqual([]);
    // (v, v) iterates non-trivial components only (no clash pair, no solo)
    const vvEq = resolveRelationalBuiltin(atom("equivalent_to", v("a"), v("b")), ctx);
    expect(vvEq.every((r) => JSON.stringify(r.atom.args[0]) !== JSON.stringify(r.atom.args[1]))).toBe(true);
    expect(vvEq.length).toBe(6);

    // disjoint_with
    expect(resolveRelationalBuiltin(atom("disjoint_with", lit("mug"), lit("mug")), ctx).map((r) => r.truth)).toEqual(["false"]);
    expect(resolveRelationalBuiltin(atom("disjoint_with", lit("mug"), lit("drinkware")), ctx).map((r) => r.truth)).toEqual(["false"]);
    expect(resolveRelationalBuiltin(atom("disjoint_with", lit("syn_a"), lit("syn_c")), ctx).map((r) => r.truth)).toEqual(["false"]);
    const mugDisj = resolveRelationalBuiltin(atom("disjoint_with", lit("mug"), lit("sedan")), ctx);
    expect(mugDisj.map((r) => r.truth)).toEqual(["true"]);
    expect(mugDisj[0]?.id).toBe("axiom:disjoint_with:drinkware:vehicle");
    expect(resolveRelationalBuiltin(atom("disjoint_with", lit("mug"), v("x")), ctx).map((r) => r.atom.args[1])).toEqual([
      lit("sedan"),
      lit("vehicle")
    ]);

    // is_a K3 mutual exclusion (ground only!)
    const negIsA = resolveDisjointExclusionForIsA(atom("is_a", lit("deploy"), lit("idempotent_op")), ctx);
    expect(negIsA).toHaveLength(1);
    expect(negIsA[0]?.truth).toBe("false");
    expect(negIsA[0]?.id).toBe("axiom:disjoint_with:non_idempotent_op:idempotent_op");
    expect(resolveDisjointExclusionForIsA(atom("is_a", lit("deploy"), v("x")), ctx)).toEqual([]);
    expect(resolveDisjointExclusionForIsA(atom("is_a", lit("deploy"), lit("non_idempotent_op")), ctx)).toEqual([]);
    expect(resolveDisjointExclusionForIsA(atom("is_a", lit("deploy"), lit("deploy")), ctx)).toEqual([]);

    // opposite_of / antonym_of
    expect(resolveRelationalBuiltin(atom("opposite_of", lit("close"), lit("open")), ctx).map((r) => r.truth)).toEqual(["true"]);
    expect(resolveRelationalBuiltin(atom("antonym_of", lit("close"), lit("open")), ctx).map((r) => r.truth)).toEqual(["true"]);
    expect(resolveRelationalBuiltin(atom("antonym_of", lit("accept"), lit("reject")), ctx)).toEqual([]);
    expect(resolveRelationalBuiltin(atom("opposite_of", lit("syn_a"), lit("syn_c")), ctx).map((r) => r.truth)).toEqual(["false"]);
    expect(resolveRelationalBuiltin(atom("opposite_of", lit("open"), lit("open")), ctx).map((r) => r.truth)).toEqual(["false"]);
  });

  it("handles depends_on/requires (non-antisymmetric), causes, enables, and non-transitive prevents", () => {
    const kb = compileKnowledgeBase([
      makePack([
        kbFact("f.dep1", "depends_on", [lit("svc_a"), lit("svc_b")]),
        kbFact("f.dep2", "depends_on", [lit("svc_b"), lit("svc_a")]),
        kbFact("f.req1", "requires", [lit("deploy"), lit("test_run")]),
        kbFact("f.req2", "requires", [lit("test_run"), lit("compile")]),
        kbFact("f.req3", "requires", [lit("compile"), lit("deps")]),
        kbFact("f.c1", "causes", [lit("missing_env"), lit("syntax_error")]),
        kbFact("f.c2", "causes", [lit("syntax_error"), lit("bad_ast")]),
        kbFact("f.en1", "enables", [lit("auth"), lit("session")]),
        kbFact("f.en2", "enables", [lit("session"), lit("checkout")]),
        kbFact("f.c_en", "causes", [lit("login_ok"), lit("auth")]),
        kbFact("f.pr1", "prevents", [lit("syntax_error"), lit("compile")]),
        kbFact("f.pr2", "prevents", [lit("compile"), lit("release_bug")])
      ])
    ]);
    const ctx = makeContext(kb);

    // mutual depends_on emits true (never false!)
    expect(resolveRelationalBuiltin(atom("depends_on", lit("svc_a"), lit("svc_b")), ctx).map((r) => r.truth)).toEqual(["true"]);
    expect(resolveRelationalBuiltin(atom("depends_on", lit("svc_b"), lit("svc_a")), ctx).map((r) => r.truth)).toEqual(["true"]);
    expect(resolveRelationalBuiltin(atom("depends_on", lit("svc_a"), lit("svc_a")), ctx)).toEqual([]);
    // requires folds into depends_on
    expect(resolveRelationalBuiltin(atom("depends_on", lit("deploy"), lit("deps")), ctx).map((r) => r.truth)).toEqual(["true"]);
    expect(resolveRelationalBuiltin(atom("requires", lit("deploy"), lit("deps")), ctx).map((r) => r.truth)).toEqual(["true"]);
    expect(resolveRelationalBuiltin(atom("requires", lit("deps"), lit("deploy")), ctx)).toEqual([]);

    // causes + enables
    expect(resolveRelationalBuiltin(atom("causes", lit("missing_env"), lit("bad_ast")), ctx).map((r) => r.truth)).toEqual(["true"]);
    expect(resolveRelationalBuiltin(atom("enables", lit("login_ok"), lit("checkout")), ctx).map((r) => r.truth)).toEqual(["true"]);

    // prevents: causes* · prevents · requires^+ (NO prevents · prevents!)
    expect(resolveRelationalBuiltin(atom("prevents", lit("syntax_error"), lit("deploy")), ctx).map((r) => r.truth)).toEqual(["true"]);
    expect(resolveRelationalBuiltin(atom("prevents", lit("missing_env"), lit("deploy")), ctx).map((r) => r.truth)).toEqual(["true"]);
    expect(resolveRelationalBuiltin(atom("prevents", lit("syntax_error"), lit("release_bug")), ctx)).toEqual([]);
    expect(resolveRelationalBuiltin(atom("prevents", lit("bad_ast"), lit("deploy")), ctx)).toEqual([]);
  });

  it("handles subset_of and member_of upward closure plus K3 set exclusion", () => {
    const kb = compileKnowledgeBase([
      makePack([
        kbFact("f.sub1", "subset_of", [lit("approved_tier"), lit("active_tier")]),
        kbFact("f.sub2", "subset_of", [lit("restricted_tier"), lit("quarantined_tier")]),
        kbFact("f.disj", "disjoint_with", [lit("active_tier"), lit("quarantined_tier")]),
        kbFact("f.mem1", "member_of", [lit("item_good"), lit("approved_tier")]),
        kbFact("f.mem2", "member_of", [lit("item_bad"), lit("restricted_tier")])
      ])
    ]);
    const ctx = makeContext(kb);

    expect(resolveRelationalBuiltin(atom("subset_of", lit("approved_tier"), lit("approved_tier")), ctx).map((r) => r.truth)).toEqual(["true"]);
    expect(resolveRelationalBuiltin(atom("subset_of", lit("approved_tier"), lit("restricted_tier")), ctx).map((r) => r.truth)).toEqual(["false"]);
    expect(resolveRelationalBuiltin(atom("member_of", lit("item_good"), lit("active_tier")), ctx).map((r) => r.truth)).toEqual(["true"]);

    const excluded = resolveRelationalBuiltin(atom("member_of", lit("item_bad"), lit("approved_tier")), ctx);
    expect(excluded).toHaveLength(1);
    expect(excluded[0]?.truth).toBe("false");
    expect(excluded[0]?.id).toBe("axiom:set_disjoint:restricted_tier:approved_tier");

    // unbound variable never emits false
    expect(resolveRelationalBuiltin(atom("member_of", lit("item_bad"), v("s")), ctx).map((r) => r.atom.args[1])).toEqual([
      lit("quarantined_tier"),
      lit("restricted_tier")
    ]);
  });

  it("keeps lit: and node: keys disjoint, merges dynamic WM/extra/derived edges, and invalidates WeakMap cache across strata", () => {
    const kb = compileKnowledgeBase([
      makePack([
        kbFact("f.disj", "disjoint_with", [lit("acid"), lit("base_alkali")]),
        kbFact("f.in_lit", "inside", [lit("n1"), lit("lit_container")])
      ])
    ]);
    const wm = makeWorkingMemory([
      {
        id: "obs.inside.1",
        predicate: "inside",
        args: [node("n1"), node("n2")],
        truth: "true",
        stepIndex: 0,
        observedAtMs: 1,
        evidenceGrade: "observed_fact"
      },
      {
        id: "obs.isa.1",
        predicate: "is_a",
        args: [node("n1"), lit("acid")],
        truth: "true",
        stepIndex: 0,
        observedAtMs: 1,
        evidenceGrade: "observed_fact"
      }
    ]);

    const extraFacts: KnowledgeFact[] = [
      kbFact("extra.in.2", "inside", [node("n2"), node("n3")])
    ];
    const ctx0 = makeContext(kb, { workingMemory: wm, extraFacts });

    // node("n1") MUST NOT collide with literal("n1")
    expect(resolveRelationalBuiltin(atom("inside", node("n1"), lit("lit_container")), ctx0)).toEqual([]);
    expect(resolveRelationalBuiltin(atom("inside", lit("n1"), node("n2")), ctx0)).toEqual([]);
    const nodeChain = resolveRelationalBuiltin(atom("inside", node("n1"), node("n3")), ctx0);
    expect(nodeChain.map((r) => r.truth)).toEqual(["true"]);

    // dynamic observation observation kind
    const directObs = resolveRelationalBuiltin(atom("inside", node("n1"), node("n2")), ctx0);
    expect(directObs[0]?.derivationStep.kind).toBe("observation");
    expect(directObs[0]?.id).toBe("obs.inside.1");

    // dynamic is_a + static disjoint_with -> K3 false on node("n1")
    const negNodeIsA = resolveDisjointExclusionForIsA(atom("is_a", node("n1"), lit("base_alkali")), ctx0);
    expect(negNodeIsA.map((r) => r.truth)).toEqual(["false"]);
    expect(negNodeIsA[0]?.id).toBe("axiom:disjoint_with:acid:base_alkali");

    // Same WorkingMemoryState object, new derivedFact added in stratum 1 -> cache invalidates cleanly!
    const derivedFact: DerivedFact = {
      id: "drv_0_s0_0",
      predicate: "inside",
      args: [node("n3"), node("n4")],
      truth: "true",
      ruleId: "r.test",
      stratum: 0,
      layer: "l1_global",
      evidenceGrade: "validated",
      bindings: {},
      supportingIds: [],
      derivationStep: {
        id: "drv_drv_0_s0_0",
        kind: "fact_rule",
        sourceId: "r.test",
        atom: atom("inside", node("n3"), node("n4")),
        truth: "true",
        layer: "l1_global",
        evidenceGrade: "validated"
      }
    };
    const ctx1 = makeContext(kb, { workingMemory: wm, extraFacts, derivedFacts: [derivedFact] });
    expect(resolveRelationalBuiltin(atom("inside", node("n1"), node("n4")), ctx0)).toEqual([]);
    expect(resolveRelationalBuiltin(atom("inside", node("n1"), node("n4")), ctx1).map((r) => r.truth)).toEqual(["true"]);
  });

  it("caps (v, v) enumeration deterministically at 512 pairs", () => {
    const facts: KnowledgeFact[] = [];
    // 45-node chain with maxDepth = 16 => 29*16 + 120 = 584 reachable pairs > 512
    for (let i = 0; i < 44; i += 1) {
      facts.push(kbFact(`f.p.${String(i).padStart(2, "0")}`, "part_of", [
        lit(`n_${String(i).padStart(2, "0")}`),
        lit(`n_${String(i + 1).padStart(2, "0")}`)
      ]));
    }
    const ctx = makeContext(compileKnowledgeBase([makePack(facts)]));
    const all = resolveRelationalBuiltin(atom("part_of", v("a"), v("b")), ctx);
    expect(all).toHaveLength(512);
    // verify deterministic sorted ordering on first few pairs
    expect(all[0]?.atom.args).toEqual([lit("n_00"), lit("n_01")]);
    expect(all[1]?.atom.args).toEqual([lit("n_00"), lit("n_02")]);
  });
});

function makeTreeWm(
  entries: readonly { readonly nodeId: string; readonly parentId?: string; readonly attrs?: Record<string, string> }[],
  observations: readonly SymbolicObservation[] = []
): WorkingMemoryState {
  const nodes = new Map<string, WorkingMemoryNodeSnapshot>();
  for (const e of entries) {
    nodes.set(e.nodeId, {
      nodeId: e.nodeId,
      ...(e.parentId !== undefined ? { parentId: e.parentId } : {}),
      childIds: [],
      attributes: e.attrs ?? {},
      actions: [],
      secretAttributeNames: []
    });
  }
  const byPred = new Map<string, SymbolicObservation[]>();
  const byNode = new Map<string, SymbolicObservation[]>();
  for (const obs of observations) {
    const list = byPred.get(obs.predicate);
    if (list !== undefined) list.push(obs);
    else byPred.set(obs.predicate, [obs]);
    for (const arg of obs.args) {
      if (arg.kind === "nodeId") {
        const nl = byNode.get(arg.nodeId);
        if (nl !== undefined) nl.push(obs);
        else byNode.set(arg.nodeId, [obs]);
      }
    }
  }
  return {
    snapshotId: "snap_tree",
    environmentId: "env_tree",
    stepIndex: 0,
    observedAtMs: 0,
    settled: true,
    context: {},
    nodes,
    rootNodeIds: [],
    observations,
    observationsByPredicate: byPred,
    observationsByNodeId: byNode,
    stateSignature: "sig_tree",
    resolveRef: () => undefined
  };
}

describe("ancestor_of node hierarchy built-in", () => {
  it("supports (bound, bound), (bound, unbound), (unbound, bound), and (unbound, unbound) via parentId", () => {
    const kb = compileKnowledgeBase([makePack([])]);
    const wm = makeTreeWm([
      { nodeId: "root" },
      { nodeId: "region", parentId: "root" },
      { nodeId: "d1", parentId: "region" },
      { nodeId: "d2", parentId: "d1" },
      { nodeId: "d3", parentId: "d2" },
      { nodeId: "d4", parentId: "d3" },
      { nodeId: "d5", parentId: "d4" },
      { nodeId: "d6", parentId: "d5" },
      { nodeId: "leaf", parentId: "d6" },
      { nodeId: "sibling", parentId: "root" }
    ]);
    const ctx = makeContext(kb, { workingMemory: wm });

    // 8-hop ancestor lookup (replaces unrolled child_of strata)
    const up = resolveRelationalBuiltin(atom("ancestor_of", node("leaf"), node("region")), ctx);
    expect(up.map((r) => r.truth)).toEqual(["true"]);
    expect(up[0]?.derivationStep.kind).toBe("observation");

    // irreflexive & antisymmetric & unrelated & literals
    expect(resolveRelationalBuiltin(atom("ancestor_of", node("leaf"), node("leaf")), ctx).map((r) => r.truth)).toEqual(["false"]);
    expect(resolveRelationalBuiltin(atom("ancestor_of", node("region"), node("leaf")), ctx).map((r) => r.truth)).toEqual(["false"]);
    expect(resolveRelationalBuiltin(atom("ancestor_of", node("leaf"), node("sibling")), ctx)).toEqual([]);
    expect(resolveRelationalBuiltin(atom("ancestor_of", lit("leaf"), lit("root")), ctx)).toEqual([]);

    // (bound, unbound)
    expect(
      resolveRelationalBuiltin(atom("ancestor_of", node("d2"), v("anc")), ctx).map((r) => r.atom.args[1])
    ).toEqual([node("d1"), node("region"), node("root")]);

    // (unbound, bound) via precomputed children index (even though parent.childIds is empty!)
    expect(
      resolveRelationalBuiltin(atom("ancestor_of", v("child"), node("region")), ctx).map((r) => r.atom.args[0])
    ).toEqual([node("d1"), node("d2"), node("d3"), node("d4"), node("d5"), node("d6"), node("leaf")]);

    // (unbound, unbound)
    const allPairs = resolveRelationalBuiltin(atom("ancestor_of", v("c"), v("a")), ctx);
    expect(allPairs.length).toBeGreaterThan(20);
    expect(allPairs.some((r) => r.atom.args[0]?.kind === "nodeId" && r.atom.args[0].nodeId === "leaf" && r.atom.args[1]?.kind === "nodeId" && r.atom.args[1].nodeId === "root")).toBe(true);
  });

  it("terminates on cycles, enforces max depth 32, and executes end-to-end inside runStratifiedInference", () => {
    const insideRule: FactRule = {
      kind: "fact",
      id: "r.ctrl_in_region",
      name: "Control inside region",
      layer: "l2_environment",
      evidenceGrade: "validated",
      stratum: 1,
      provenance: {
        supportCount: 10,
        distinctContextCount: 5,
        logicalCounterexampleCount: 0,
        environmentFaultCount: 0,
        specificity: 2,
        recencyMs: 1_000,
        linguisticMatchStrength: 1,
        supportIds: ["test"],
        logicalCounterexampleIds: [],
        source: "test"
      },
      when: [
        { atom: atom("is_region", v("r")) },
        { atom: atom("ancestor_of", v("c"), v("r")) }
      ],
      assert: atom("in_region", v("c"), v("r"))
    };
    const payload = {
      schemaVersion: "1.0.0" as const,
      id: "pack.l2.ancestor-test",
      version: "1.0.0",
      name: "Ancestor Test Pack",
      layer: "l2_environment" as const,
      facts: [],
      lexicon: [],
      rules: [insideRule]
    };
    const kb = compileKnowledgeBase([{ ...payload, digest: computeKnowledgePackDigest(payload) }]);

    // Cycle safety
    const cycleWm = makeTreeWm([
      { nodeId: "c1", parentId: "c2" },
      { nodeId: "c2", parentId: "c3" },
      { nodeId: "c3", parentId: "c1" }
    ]);
    const cycleCtx = makeContext(kb, { workingMemory: cycleWm });
    expect(resolveRelationalBuiltin(atom("ancestor_of", node("c1"), node("c3")), cycleCtx)).toEqual([]);
    expect(
      resolveRelationalBuiltin(atom("ancestor_of", node("c1"), v("a")), cycleCtx).map((r) => r.atom.args[1])
    ).toEqual([node("c2"), node("c3")]);

    // Depth bound = 32
    const deepEntries: { nodeId: string; parentId?: string }[] = [{ nodeId: "n_00" }];
    for (let i = 1; i <= 34; i += 1) {
      deepEntries.push({ nodeId: `n_${String(i).padStart(2, "0")}`, parentId: `n_${String(i - 1).padStart(2, "0")}` });
    }
    const deepWm = makeTreeWm(deepEntries);
    const deepCtx = makeContext(kb, { workingMemory: deepWm });
    expect(resolveRelationalBuiltin(atom("ancestor_of", node("n_32"), node("n_00")), deepCtx).map((r) => r.truth)).toEqual(["true"]);
    expect(resolveRelationalBuiltin(atom("ancestor_of", node("n_33"), node("n_00")), deepCtx)).toEqual([]);

    // End-to-end inside runStratifiedInference via FactRule
    const inferWm = makeTreeWm(
      [
        { nodeId: "region_a" },
        { nodeId: "mid_1", parentId: "region_a" },
        { nodeId: "mid_2", parentId: "mid_1" },
        { nodeId: "mid_3", parentId: "mid_2" },
        { nodeId: "mid_4", parentId: "mid_3" },
        { nodeId: "mid_5", parentId: "mid_4" },
        { nodeId: "mid_6", parentId: "mid_5" },
        { nodeId: "ctrl_x", parentId: "mid_6" }
      ],
      [
        {
          id: "obs.region_a",
          predicate: "is_region",
          args: [node("region_a")],
          truth: "true",
          stepIndex: 0,
          observedAtMs: 1,
          evidenceGrade: "observed_fact"
        }
      ]
    );
    const inferred = runStratifiedInference({ kb, workingMemory: inferWm });
    const derived = inferred.derivedFactsByPredicate.get("in_region") ?? [];
    expect(derived.some((f) => f.args[0]?.kind === "nodeId" && f.args[0].nodeId === "ctrl_x" && f.args[1]?.kind === "nodeId" && f.args[1].nodeId === "region_a")).toBe(true);
  });
});
