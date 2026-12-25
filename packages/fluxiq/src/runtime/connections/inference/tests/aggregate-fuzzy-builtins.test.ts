import type {
  FactAtom,
  FactRule,
  FactTerm,
  KnowledgeFact,
  SymbolicObservation
} from "@fluxiq/contracts/connections";
import { describe, expect, it } from "vitest";
import { compileKnowledgeBase, isAtomCompleteInManifest } from "../../knowledge-base/index.ts";
import type { SliceManifest } from "../../knowledge-base/index.ts";
import type { WorkingMemoryState } from "../../working-memory/index.ts";
import { resolveAggregateBuiltin } from "../aggregate-builtins.ts";
import { resolveBuiltinAssertions } from "../builtins.ts";
import { MAX_FORMAT_LEN } from "../format-valid.ts";
import { runStratifiedInference } from "../forward-chain.ts";
import {
  boundedLevenshteinDistance,
  computeTokenSimilarity,
  resolveFuzzyMatch
} from "../fuzzy-builtins.ts";
import type { DerivedFact, UnificationContext } from "../types.ts";
import { evaluateConditionClauses, unifyAtomArgs } from "../unify.ts";

function lit(value: string | number | boolean | null): FactTerm {
  return { kind: "literal", value };
}

function node(nodeId: string): FactTerm {
  return { kind: "nodeId", nodeId };
}

function v(name: string): FactTerm {
  return { kind: "variable", name };
}

function makeObs(
  id: string,
  predicate: string,
  args: readonly FactTerm[],
  truth: "true" | "false" | "unknown" = "true"
): SymbolicObservation {
  return {
    id,
    predicate,
    args: [...args],
    truth,
    stepIndex: 0,
    observedAtMs: 1_000,
    evidenceGrade: "observed_fact",
    source: "unit-test"
  };
}

function makeWorkingMemory(observations: readonly SymbolicObservation[]): WorkingMemoryState {
  const byPredicate = new Map<string, SymbolicObservation[]>();
  for (const obs of observations) {
    const bucket = byPredicate.get(obs.predicate);
    if (bucket !== undefined) bucket.push(obs);
    else byPredicate.set(obs.predicate, [obs]);
  }
  return {
    snapshotId: "snap_agg_test",
    environmentId: "env_agg_test",
    stepIndex: 0,
    observedAtMs: 1_000,
    settled: true,
    context: {},
    nodes: new Map(),
    rootNodeIds: [],
    observations,
    observationsByPredicate: byPredicate,
    observationsByNodeId: new Map(),
    stateSignature: "sig_agg_test",
    resolveRef: () => undefined
  };
}

function makeContext(options: {
  readonly observations?: readonly SymbolicObservation[];
  readonly derivedFacts?: readonly DerivedFact[];
  readonly extraFacts?: readonly KnowledgeFact[];
  readonly kbFacts?: readonly KnowledgeFact[];
  readonly manifest?: SliceManifest;
}): UnificationContext {
  const kb = compileKnowledgeBase(
    options.kbFacts !== undefined && options.kbFacts.length > 0
      ? [
          {
            schemaVersion: "1.0.0",
            id: "pack.agg.test",
            version: "1.0.0",
            name: "Agg Test",
            layer: "l1_global",
            facts: [...options.kbFacts],
            lexicon: [],
            rules: []
          }
        ]
      : []
  );

  const derivedFacts = options.derivedFacts ?? [];
  const derivedFactsByPredicate = new Map<string, DerivedFact[]>();
  for (const df of derivedFacts) {
    const bucket = derivedFactsByPredicate.get(df.predicate);
    if (bucket !== undefined) bucket.push(df);
    else derivedFactsByPredicate.set(df.predicate, [df]);
  }

  return {
    kb,
    workingMemory: makeWorkingMemory(options.observations ?? []),
    derivedFacts,
    derivedFactsByPredicate,
    extraFacts: options.extraFacts ?? [],
    inputBindings: {},
    ...(options.manifest !== undefined
      ? { isAtomComplete: (atom: FactAtom) => isAtomCompleteInManifest(options.manifest!, atom) }
      : {})
  };
}

function makeManifest(complete: readonly string[], truncated: readonly string[]): SliceManifest {
  return {
    retrievalPolicyVersion: "fluxiq.kb-slice.v1",
    mountedLayerDigests: [],
    workspaceEpoch: 0,
    completePredicates: [...complete],
    truncatedPredicates: [...truncated],
    completeBoundKeys: new Map(),
    sliceDigest: "slice_test",
    budgetUsed: { facts: 0, lexicon: 0, rules: 0, activationHops: 0 }
  };
}

function readBoundNumber(atom: FactAtom, context: UnificationContext, varName: string): number {
  const assertions = resolveBuiltinAssertions(atom, context);
  expect(assertions).toHaveLength(1);
  expect(assertions[0]?.truth).toBe("true");
  const bindings = unifyAtomArgs(atom.args, assertions[0]!.atom.args, {}, context.kb.isSubtypeOf);
  const term = bindings?.[varName];
  expect(term?.kind).toBe("literal");
  return term?.kind === "literal" && typeof term.value === "number" ? term.value : Number.NaN;
}

describe("inference aggregate, set, and bounded quantifier built-ins", () => {
  it("computes agg_count and agg_count_where accurately across observations and derived facts with K3 false override", () => {
    const derivedFact: DerivedFact = {
      id: "drv_cart_3",
      predicate: "cart_item",
      args: [node("n3"), lit("active")],
      truth: "true",
      ruleId: "r_cart",
      stratum: 0,
      layer: "l2_environment",
      evidenceGrade: "validated",
      bindings: {},
      supportingIds: [],
      derivationStep: {
        id: "step_cart_3",
        kind: "fact_rule",
        sourceId: "r_cart",
        atom: { predicate: "cart_item", args: [node("n3"), lit("active")] },
        truth: "true",
        layer: "l2_environment",
        evidenceGrade: "validated"
      }
    };
    const context = makeContext({
      observations: [
        makeObs("o1", "cart_item", [node("n1"), lit("active")], "true"),
        makeObs("o2", "cart_item", [node("n2"), lit("paused")], "true"),
        makeObs("o3", "cart_item", [node("n4"), lit("active")], "true"),
        makeObs("o4", "cart_item", [node("n4"), lit("active")], "false")
      ],
      derivedFacts: [derivedFact]
    });

    // n4 is refuted by false observation, leaving n1, n2, n3 (count = 3).
    expect(readBoundNumber({ predicate: "agg_count", args: [lit("cart_item"), v("c")] }, context, "c")).toBe(3);
    expect(
      resolveAggregateBuiltin({ predicate: "agg_count", args: [lit("cart_item"), lit(3)] }, context)[0]?.truth
    ).toBe("true");
    expect(
      resolveAggregateBuiltin({ predicate: "agg_count", args: [lit("cart_item"), lit(4)] }, context)[0]?.truth
    ).toBe("false");

    // Only n1 and n3 have arg1 === "active".
    expect(
      readBoundNumber(
        { predicate: "agg_count_where", args: [lit("cart_item"), lit(1), lit("active"), v("c")] },
        context,
        "c"
      )
    ).toBe(2);
    expect(
      readBoundNumber(
        { predicate: "agg_count_where", args: [lit("cart_item"), lit(1), lit("paused"), v("c")] },
        context,
        "c"
      )
    ).toBe(1);
    expect(
      readBoundNumber(
        { predicate: "agg_count_where", args: [lit("cart_item"), lit(0), node("n1"), v("c")] },
        context,
        "c"
      )
    ).toBe(1);
  });

  it("computes agg_sum, agg_min, agg_max and normalizes IEEE-754 float drift", () => {
    const context = makeContext({
      observations: [
        makeObs("p1", "line_price", [node("n1"), lit(0.1)]),
        makeObs("p2", "line_price", [node("n2"), lit(0.2)]),
        makeObs("p3", "line_price", [node("n3"), lit(19.7)]),
        makeObs("p4", "line_price", [node("n4"), lit(999)], "false"),
        makeObs("p5", "line_price", [node("n5"), lit("non-numeric")])
      ]
    });

    expect(readBoundNumber({ predicate: "agg_sum", args: [lit("line_price"), lit(1), v("s")] }, context, "s")).toBe(20);
    expect(readBoundNumber({ predicate: "agg_min", args: [lit("line_price"), lit(1), v("m")] }, context, "m")).toBe(0.1);
    expect(readBoundNumber({ predicate: "agg_max", args: [lit("line_price"), lit(1), v("x")] }, context, "x")).toBe(19.7);
  });

  it("fails closed to K3 unknown on incomplete SliceManifest predicates, unknown buckets, and empty numeric aggregates", () => {
    const truncatedManifest = makeManifest(["filled_input"], ["required_input", "line_price"]);
    const incompleteCtx = makeContext({
      observations: [
        makeObs("p1", "line_price", [node("n1"), lit(10)]),
        makeObs("r1", "required_input", [node("n1")]),
        makeObs("f1", "filled_input", [node("n1")])
      ],
      manifest: truncatedManifest
    });

    expect(
      evaluateConditionClauses([{ atom: { predicate: "agg_count", args: [lit("line_price"), v("c")] } }], incompleteCtx)
        .truth
    ).toBe("unknown");
    expect(
      evaluateConditionClauses([{ atom: { predicate: "agg_sum", args: [lit("line_price"), lit(1), v("s")] } }], incompleteCtx)
        .truth
    ).toBe("unknown");
    expect(
      evaluateConditionClauses([{ atom: { predicate: "set_subset", args: [lit("required_input"), lit("filled_input")] } }], incompleteCtx)
        .truth
    ).toBe("unknown");
    expect(
      evaluateConditionClauses([{ atom: { predicate: "forall_matching", args: [lit("required_input"), lit("filled_input")] } }], incompleteCtx)
        .truth
    ).toBe("unknown");

    // Empty numeric predicates fail closed to unknown; agg_count yields 0 when complete.
    const emptyCtx = makeContext({
      observations: [],
      manifest: makeManifest(["empty_pred"], [])
    });
    expect(readBoundNumber({ predicate: "agg_count", args: [lit("empty_pred"), v("c")] }, emptyCtx, "c")).toBe(0);
    expect(resolveAggregateBuiltin({ predicate: "agg_sum", args: [lit("empty_pred"), lit(1), v("s")] }, emptyCtx)).toEqual([]);
    expect(resolveAggregateBuiltin({ predicate: "agg_min", args: [lit("empty_pred"), lit(1), v("m")] }, emptyCtx)).toEqual([]);
    expect(resolveAggregateBuiltin({ predicate: "agg_max", args: [lit("empty_pred"), lit(1), v("x")] }, emptyCtx)).toEqual([]);

    // Unknown observation bucket fails closed.
    const unknownObsCtx = makeContext({
      observations: [
        makeObs("u1", "item_flag", [node("n1")], "true"),
        makeObs("u2", "item_flag", [node("n2")], "unknown")
      ]
    });
    expect(resolveAggregateBuiltin({ predicate: "agg_count", args: [lit("item_flag"), v("c")] }, unknownObsCtx)).toEqual([]);
  });

  it("evaluates set_subset and forall_matching with exact K3 semantics", () => {
    const completeCtx = makeContext({
      observations: [
        makeObs("r1", "required_input", [node("n1")]),
        makeObs("r2", "required_input", [node("n2")]),
        makeObs("f1", "filled_input", [node("n1")]),
        makeObs("f2", "filled_input", [node("n2")]),
        makeObs("f3", "filled_input", [node("n3")]),
        makeObs("a1", "requested_tag", [lit("fast")]),
        makeObs("a2", "requested_tag", [lit("safe")]),
        makeObs("b1", "allowed_tag", [lit("fast")]),
        makeObs("b2", "allowed_tag", [lit("safe")])
      ]
    });
    expect(
      resolveBuiltinAssertions({ predicate: "set_subset", args: [lit("requested_tag"), lit("allowed_tag")] }, completeCtx)[0]?.truth
    ).toBe("true");
    expect(
      resolveBuiltinAssertions({ predicate: "forall_matching", args: [lit("required_input"), lit("filled_input")] }, completeCtx)[0]?.truth
    ).toBe("true");

    // Empty domain: set_subset is vacuously true, while forall_matching requires >=1 true member -> unknown.
    const emptyDomainCtx = makeContext({
      observations: [makeObs("f1", "filled_input", [node("n1")])]
    });
    expect(
      resolveBuiltinAssertions({ predicate: "set_subset", args: [lit("required_input"), lit("filled_input")] }, emptyDomainCtx)[0]?.truth
    ).toBe("true");
    expect(
      resolveBuiltinAssertions({ predicate: "forall_matching", args: [lit("required_input"), lit("filled_input")] }, emptyDomainCtx)
    ).toEqual([]);

    // Missing member in checkPred -> false; explicit unknown in checkPred -> unknown.
    const missingCtx = makeContext({
      observations: [
        makeObs("r1", "required_input", [node("n1")]),
        makeObs("r2", "required_input", [node("n2")]),
        makeObs("f1", "filled_input", [node("n1")])
      ]
    });
    expect(
      resolveBuiltinAssertions({ predicate: "forall_matching", args: [lit("required_input"), lit("filled_input")] }, missingCtx)[0]?.truth
    ).toBe("false");
    expect(
      resolveBuiltinAssertions({ predicate: "set_subset", args: [lit("required_input"), lit("filled_input")] }, missingCtx)[0]?.truth
    ).toBe("false");

    const unknownCheckCtx = makeContext({
      observations: [
        makeObs("r1", "required_input", [node("n1")]),
        makeObs("f1", "filled_input", [node("n1")], "unknown")
      ]
    });
    expect(
      resolveBuiltinAssertions({ predicate: "forall_matching", args: [lit("required_input"), lit("filled_input")] }, unknownCheckCtx)
    ).toEqual([]);
  });

  it("integrates aggregates and forall_matching inside stratified FactRules", () => {
    const readyRule: FactRule = {
      kind: "fact",
      id: "rule.form_ready",
      stratum: 0,
      layer: "l2_environment",
      evidenceGrade: "validated",
      provenance: {
        supportCount: 2,
        distinctContextCount: 1,
        logicalCounterexampleCount: 0,
        environmentFaultCount: 0,
        specificity: 2,
        recencyMs: 1_000,
        linguisticMatchStrength: 1,
        supportIds: ["t"],
        logicalCounterexampleIds: [],
        source: "unit-test"
      },
      when: [
        { atom: { predicate: "forall_matching", args: [lit("required_input"), lit("filled_input")] } },
        { atom: { predicate: "agg_sum", args: [lit("line_price"), lit(1), v("total")] } },
        { atom: { predicate: "math_eval", args: [lit("lte"), v("total"), lit(100)] } }
      ],
      assert: { predicate: "ready_to_submit", args: [v("total")] },
      enabled: true
    };
    const kb = compileKnowledgeBase([
      {
        schemaVersion: "1.0.0",
        id: "pack.agg.rule",
        version: "1.0.0",
        name: "Agg Rule Pack",
        layer: "l2_environment",
        facts: [],
        lexicon: [],
        rules: [readyRule]
      }
    ]);
    const wm = makeWorkingMemory([
      makeObs("r1", "required_input", [node("n1")]),
      makeObs("f1", "filled_input", [node("n1")]),
      makeObs("p1", "line_price", [node("n1"), lit(45)]),
      makeObs("p2", "line_price", [node("n2"), lit(35)])
    ]);

    const inf = runStratifiedInference({ kb, workingMemory: wm });
    const derived = inf.derivedFactsByPredicate.get("ready_to_submit") ?? [];
    expect(derived).toHaveLength(1);
    expect(derived[0]?.args).toEqual([lit(80)]);
  });
});

describe("inference fuzzy_match deterministic built-in", () => {
  it("matches typos, UI copy variants, and reordered tokens without regex compilation", () => {
    const RealRegExp = globalThis.RegExp;
    let regexpConstructions = 0;
    globalThis.RegExp = new Proxy(RealRegExp, {
      construct(target, args, newTarget) {
        regexpConstructions += 1;
        return Reflect.construct(target, args, newTarget);
      },
      apply(target, thisArg, args) {
        regexpConstructions += 1;
        return Reflect.apply(target, thisArg, args);
      }
    });

    try {
      expect(boundedLevenshteinDistance("chekout", "checkout", 2)).toBe(1);
      expect(boundedLevenshteinDistance("abcdef", "xyz123", 2)).toBeUndefined();
      expect(computeTokenSimilarity("Order Summary", "Summary Order")).toBe(1);

      const typo = resolveFuzzyMatch({
        predicate: "fuzzy_match",
        args: [lit("Chekout"), lit("Checkout"), lit(1)]
      });
      expect(typo[0]?.truth).toBe("true");
      expect(typo[0]?.matchStrength).toBeCloseTo(0.875, 4);

      const copyVariant = resolveFuzzyMatch({
        predicate: "fuzzy_match",
        args: [lit("Add to Bag"), lit("Add to Basket"), lit(0.65)]
      });
      expect(copyVariant[0]?.truth).toBe("true");
      expect(copyVariant[0]?.matchStrength).toBeGreaterThanOrEqual(0.65);

      const reordered = resolveFuzzyMatch({
        predicate: "fuzzy_match",
        args: [lit("Order Summary"), lit("Summary Order"), lit(0.9)]
      });
      expect(reordered[0]?.truth).toBe("true");
      expect(reordered[0]?.matchStrength).toBe(1);

      const unrelated = resolveFuzzyMatch({
        predicate: "fuzzy_match",
        args: [lit("Submit Order"), lit("Cancel Order"), lit(0.65)]
      });
      expect(unrelated[0]?.truth).toBe("false");
      expect(unrelated[0]?.matchStrength).toBeUndefined();

      const exactZero = resolveFuzzyMatch({
        predicate: "fuzzy_match",
        args: [lit("  Add---to  Bag! "), lit("add to bag"), lit(0)]
      });
      expect(exactZero[0]?.truth).toBe("true");
      expect(regexpConstructions).toBe(0);
    } finally {
      globalThis.RegExp = RealRegExp;
    }
  });

  it("fails closed to K3 unknown on oversized strings, unbound variables, and invalid thresholds", () => {
    const tooLong = "a".repeat(MAX_FORMAT_LEN + 1);
    expect(
      resolveFuzzyMatch({ predicate: "fuzzy_match", args: [lit(tooLong), lit("a"), lit(0.5)] })
    ).toEqual([]);
    expect(
      resolveFuzzyMatch({ predicate: "fuzzy_match", args: [v("label"), lit("Checkout"), lit(1)] })
    ).toEqual([]);
    expect(
      resolveFuzzyMatch({ predicate: "fuzzy_match", args: [lit("a"), lit("b"), lit(-1)] })
    ).toEqual([]);
    expect(
      resolveFuzzyMatch({ predicate: "fuzzy_match", args: [lit("a"), lit("b"), lit(1.5)] })
    ).toEqual([]);
    expect(
      resolveFuzzyMatch({ predicate: "fuzzy_match", args: [lit("a"), lit("b"), lit(Number.NaN)] })
    ).toEqual([]);
  });
});
