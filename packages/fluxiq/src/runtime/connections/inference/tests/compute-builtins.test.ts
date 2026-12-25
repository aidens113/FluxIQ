import type {
  FactAtom,
  FactTerm,
  KnowledgeFact,
  SymbolicObservation
} from "@fluxiq/contracts/connections";
import { describe, expect, it } from "vitest";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import type { WorkingMemoryState } from "../../working-memory/index.ts";
import { resolveComputeBuiltin } from "../compute-builtins.ts";
import { MAX_FORMAT_LEN, MAX_JSON_LEN } from "../format-valid.ts";
import type { DerivedFact, UnificationContext } from "../types.ts";
import { unifyAtomArgs } from "../unify.ts";

function lit(value: string | number | boolean | null): FactTerm {
  return { kind: "literal", value };
}

function v(name: string): FactTerm {
  return { kind: "variable", name };
}

function makeWorkingMemory(observations: readonly SymbolicObservation[] = []): WorkingMemoryState {
  const byPredicate = new Map<string, SymbolicObservation[]>();
  for (const obs of observations) {
    const bucket = byPredicate.get(obs.predicate);
    if (bucket !== undefined) bucket.push(obs);
    else byPredicate.set(obs.predicate, [obs]);
  }
  return {
    snapshotId: "snap_compute_test",
    environmentId: "env_compute_test",
    stepIndex: 0,
    observedAtMs: 0,
    settled: true,
    context: {},
    nodes: new Map(),
    rootNodeIds: [],
    observations,
    observationsByPredicate: byPredicate,
    observationsByNodeId: new Map(),
    stateSignature: "sig_compute_test",
    resolveRef: () => undefined
  };
}

function makeContext(options?: {
  readonly kbFacts?: readonly KnowledgeFact[];
  readonly extraFacts?: readonly KnowledgeFact[];
  readonly observations?: readonly SymbolicObservation[];
  readonly derivedFacts?: readonly DerivedFact[];
}): UnificationContext {
  const kb = compileKnowledgeBase(
    options?.kbFacts !== undefined && options.kbFacts.length > 0
      ? [
          {
            schemaVersion: "1.0.0",
            id: "pack.compute.test",
            version: "1.0.0",
            name: "Compute Test Pack",
            layer: "l1_global",
            facts: [...options.kbFacts],
            lexicon: [],
            rules: []
          }
        ]
      : []
  );

  const derivedFacts = options?.derivedFacts ?? [];
  const derivedFactsByPredicate = new Map<string, DerivedFact[]>();
  for (const df of derivedFacts) {
    const bucket = derivedFactsByPredicate.get(df.predicate);
    if (bucket !== undefined) bucket.push(df);
    else derivedFactsByPredicate.set(df.predicate, [df]);
  }

  return {
    kb,
    workingMemory: makeWorkingMemory(options?.observations),
    derivedFacts,
    derivedFactsByPredicate,
    extraFacts: options?.extraFacts ?? [],
    inputBindings: {}
  };
}

function expectBoundNumber(
  atom: FactAtom,
  context: UnificationContext,
  varName: string
): number {
  const assertions = resolveComputeBuiltin(atom, context);
  expect(assertions).toHaveLength(1);
  const first = assertions[0]!;
  expect(first.truth).toBe("true");
  expect(first.derivationStep.kind).toBe("fact");
  expect(first.derivationStep.layer).toBe("l1_global");
  expect(first.derivationStep.evidenceGrade).toBe("promoted");
  const bindings = unifyAtomArgs(atom.args, first.atom.args, {}, context.kb.isSubtypeOf);
  expect(bindings).toBeDefined();
  const term = bindings?.[varName];
  expect(term?.kind).toBe("literal");
  if (term?.kind !== "literal" || typeof term.value !== "number") {
    throw new Error(`Expected numeric binding for ${varName}`);
  }
  return term.value;
}

function expectGroundTruth(
  atom: FactAtom,
  context: UnificationContext,
  expected: "true" | "false"
): void {
  const assertions = resolveComputeBuiltin(atom, context);
  expect(assertions).toHaveLength(1);
  const first = assertions[0]!;
  expect(first.truth).toBe(expected);
  const bindings = unifyAtomArgs(atom.args, first.atom.args, {}, context.kb.isSubtypeOf);
  expect(bindings).toBeDefined();
}

function expectUnknown(atom: FactAtom, context: UnificationContext): void {
  expect(resolveComputeBuiltin(atom, context)).toEqual([]);
}

describe("compute-builtins: math_eval", () => {
  const ctx = makeContext();

  it("evaluates all unary and binary functional arithmetic operations", () => {
    expect(expectBoundNumber({ predicate: "math_eval", args: [lit("abs"), lit(-42.5), v("r")] }, ctx, "r")).toBe(42.5);
    expect(expectBoundNumber({ predicate: "math_eval", args: [lit("round"), lit(3.6), v("r")] }, ctx, "r")).toBe(4);
    expect(expectBoundNumber({ predicate: "math_eval", args: [lit("round"), lit(3.14159), lit(2), v("r")] }, ctx, "r")).toBe(3.14);
    expect(expectBoundNumber({ predicate: "math_eval", args: [lit("round"), lit(1234), lit(-2), v("r")] }, ctx, "r")).toBe(1200);
    expect(expectBoundNumber({ predicate: "math_eval", args: [lit("floor"), lit(-2.1), v("r")] }, ctx, "r")).toBe(-3);
    expect(expectBoundNumber({ predicate: "math_eval", args: [lit("ceil"), lit(2.1), v("r")] }, ctx, "r")).toBe(3);
    expect(expectBoundNumber({ predicate: "math_eval", args: [lit("add"), lit(0.1), lit(0.2), v("r")] }, ctx, "r")).toBe(0.3);
    expect(expectBoundNumber({ predicate: "math_eval", args: [lit("sub"), lit(10), lit(3.5), v("r")] }, ctx, "r")).toBe(6.5);
    expect(expectBoundNumber({ predicate: "math_eval", args: [lit("mul"), lit(-0), lit(5), v("r")] }, ctx, "r")).toBe(0);
    expect(expectBoundNumber({ predicate: "math_eval", args: [lit("div"), lit(15), lit(4), v("r")] }, ctx, "r")).toBe(3.75);
    expect(expectBoundNumber({ predicate: "math_eval", args: [lit("mod"), lit(17), lit(5), v("r")] }, ctx, "r")).toBe(2);
    expect(expectBoundNumber({ predicate: "math_eval", args: [lit("pow"), lit(2), lit(10), v("r")] }, ctx, "r")).toBe(1024);
    expect(expectBoundNumber({ predicate: "math_eval", args: [lit("min"), lit(9), lit(-3), v("r")] }, ctx, "r")).toBe(-3);
    expect(expectBoundNumber({ predicate: "math_eval", args: [lit("max"), lit(9), lit(-3), v("r")] }, ctx, "r")).toBe(9);
    expect(expectBoundNumber({ predicate: "math_eval", args: [lit("ratio"), lit(3), lit(6), v("r")] }, ctx, "r")).toBe(0.5);
    expect(expectBoundNumber({ predicate: "math_eval", args: [lit("percent_of"), lit(15), lit(200), v("r")] }, ctx, "r")).toBe(30);
    expect(expectBoundNumber({ predicate: "math_eval", args: [lit("delta"), lit(125), lit(100), v("r")] }, ctx, "r")).toBe(25);
  });

  it("supports ground verification and tolerance/comparison predicates", () => {
    expectGroundTruth({ predicate: "math_eval", args: [lit("add"), lit(2), lit(3), lit(5)] }, ctx, "true");
    expectGroundTruth({ predicate: "math_eval", args: [lit("add"), lit(2), lit(3), lit(6)] }, ctx, "false");
    expectGroundTruth({ predicate: "math_eval", args: [lit("within_tolerance"), lit(1.3), lit(1.2), lit(0.1)] }, ctx, "true");
    expectGroundTruth({ predicate: "math_eval", args: [lit("within_tolerance"), lit(1.5), lit(1.2), lit(0.1)] }, ctx, "false");

    const boundTol = resolveComputeBuiltin(
      { predicate: "math_eval", args: [lit("within_tolerance"), lit(10.05), lit(10), lit(0.1), v("ok")] },
      ctx
    );
    expect(boundTol).toHaveLength(1);
    expect(boundTol[0]?.truth).toBe("true");
    expect(boundTol[0]?.atom.args[4]).toEqual(lit(true));

    expectGroundTruth({ predicate: "math_eval", args: [lit("within_tolerance"), lit(10.05), lit(10), lit(0.1), lit(true)] }, ctx, "true");
    expectGroundTruth({ predicate: "math_eval", args: [lit("within_tolerance"), lit(10.05), lit(10), lit(0.1), lit(false)] }, ctx, "false");

    expectGroundTruth({ predicate: "math_eval", args: [lit("gt"), lit(110), lit(100)] }, ctx, "true");
    expectGroundTruth({ predicate: "math_eval", args: [lit("gt"), lit(100), lit(100)] }, ctx, "false");
    expectGroundTruth({ predicate: "math_eval", args: [lit("gte"), lit(100), lit(100)] }, ctx, "true");
    expectGroundTruth({ predicate: "math_eval", args: [lit("lt"), lit(99), lit(100)] }, ctx, "true");
    expectGroundTruth({ predicate: "math_eval", args: [lit("lte"), lit(100), lit(99)] }, ctx, "false");
  });

  it("returns K3 unknown ([]) on domain errors, non-finite values, or bad arity/types", () => {
    expectUnknown({ predicate: "math_eval", args: [lit("div"), lit(10), lit(0), v("r")] }, ctx);
    expectUnknown({ predicate: "math_eval", args: [lit("mod"), lit(10), lit(0), v("r")] }, ctx);
    expectUnknown({ predicate: "math_eval", args: [lit("ratio"), lit(10), lit(0), v("r")] }, ctx);
    expectUnknown({ predicate: "math_eval", args: [lit("pow"), lit(10), lit(1000), v("r")] }, ctx);
    expectUnknown({ predicate: "math_eval", args: [lit("pow"), lit(-2), lit(0.5), v("r")] }, ctx);
    expectUnknown({ predicate: "math_eval", args: [lit("within_tolerance"), lit(10), lit(10), lit(-0.1)] }, ctx);
    expectUnknown({ predicate: "math_eval", args: [lit("round"), lit(1.23), lit(11), v("r")] }, ctx);
    expectUnknown({ predicate: "math_eval", args: [lit("round"), lit(1.23), lit(1.5), v("r")] }, ctx);
    expectUnknown({ predicate: "math_eval", args: [lit("add"), v("a"), lit(2), v("r")] }, ctx);
    expectUnknown({ predicate: "math_eval", args: [lit("add"), lit(Number.NaN), lit(2), v("r")] }, ctx);
    expectUnknown({ predicate: "math_eval", args: [lit("add"), lit(Number.POSITIVE_INFINITY), lit(2), v("r")] }, ctx);
    expectUnknown({ predicate: "math_eval", args: [lit("unknown_op"), lit(1), lit(2), v("r")] }, ctx);
    expectUnknown({ predicate: "math_eval", args: [lit("add"), lit(1), lit(2), lit("three")] }, ctx);
    expectUnknown({ predicate: "math_eval", args: [lit("within_tolerance"), lit(10), lit(10), lit(1), lit("yes")] }, ctx);
  });
});

describe("compute-builtins: unit_convert", () => {
  const ctx = makeContext();

  it("converts accurately across all 16 unit dimensions", () => {
    // 1. length
    expect(expectBoundNumber({ predicate: "unit_convert", args: [lit(1), lit("foot"), lit("cm"), v("r")] }, ctx, "r")).toBeCloseTo(30.48, 9);
    expect(expectBoundNumber({ predicate: "unit_convert", args: [lit(1), lit("mile"), lit("m"), v("r")] }, ctx, "r")).toBeCloseTo(1609.344, 9);
    // 2. mass
    expect(expectBoundNumber({ predicate: "unit_convert", args: [lit(1), lit("lb"), lit("kg"), v("r")] }, ctx, "r")).toBeCloseTo(0.45359237, 9);
    expect(expectBoundNumber({ predicate: "unit_convert", args: [lit(16), lit("oz"), lit("lb"), v("r")] }, ctx, "r")).toBeCloseTo(1, 9);
    // 3. time
    expect(expectBoundNumber({ predicate: "unit_convert", args: [lit(2), lit("hour"), lit("minute"), v("r")] }, ctx, "r")).toBe(120);
    expect(expectBoundNumber({ predicate: "unit_convert", args: [lit(1), lit("week"), lit("day"), v("r")] }, ctx, "r")).toBe(7);
    // 4. temperature (affine via Kelvin)
    expect(expectBoundNumber({ predicate: "unit_convert", args: [lit(-40), lit("fahrenheit"), lit("celsius"), v("r")] }, ctx, "r")).toBe(-40);
    expect(expectBoundNumber({ predicate: "unit_convert", args: [lit(230), lit("fahrenheit"), lit("celsius"), v("r")] }, ctx, "r")).toBe(110);
    expect(expectBoundNumber({ predicate: "unit_convert", args: [lit(0), lit("celsius"), lit("kelvin"), v("r")] }, ctx, "r")).toBe(273.15);
    expect(expectBoundNumber({ predicate: "unit_convert", args: [lit(-459.67), lit("fahrenheit"), lit("kelvin"), v("r")] }, ctx, "r")).toBe(0);
    // 5. area
    expect(expectBoundNumber({ predicate: "unit_convert", args: [lit(1), lit("hectare"), lit("m2"), v("r")] }, ctx, "r")).toBe(10000);
    expect(expectBoundNumber({ predicate: "unit_convert", args: [lit(1), lit("acre"), lit("sq_yd"), v("r")] }, ctx, "r")).toBeCloseTo(4840, 9);
    // 6. volume
    expect(expectBoundNumber({ predicate: "unit_convert", args: [lit(1), lit("cubic_meter"), lit("l"), v("r")] }, ctx, "r")).toBe(1000);
    expect(expectBoundNumber({ predicate: "unit_convert", args: [lit(1), lit("gallon"), lit("fl_oz"), v("r")] }, ctx, "r")).toBeCloseTo(128, 9);
    // 7. speed
    expect(expectBoundNumber({ predicate: "unit_convert", args: [lit(36), lit("km_per_h"), lit("m_per_s"), v("r")] }, ctx, "r")).toBe(10);
    expect(expectBoundNumber({ predicate: "unit_convert", args: [lit(1), lit("knot"), lit("km_per_h"), v("r")] }, ctx, "r")).toBeCloseTo(1.852, 9);
    // 8. force
    expect(expectBoundNumber({ predicate: "unit_convert", args: [lit(1), lit("kN"), lit("newton"), v("r")] }, ctx, "r")).toBe(1000);
    expect(expectBoundNumber({ predicate: "unit_convert", args: [lit(1), lit("lbf"), lit("newton"), v("r")] }, ctx, "r")).toBeCloseTo(4.44822161526, 9);
    // 9. energy
    expect(expectBoundNumber({ predicate: "unit_convert", args: [lit(1), lit("kwh"), lit("MJ"), v("r")] }, ctx, "r")).toBe(3.6);
    expect(expectBoundNumber({ predicate: "unit_convert", args: [lit(1), lit("kcal"), lit("joule"), v("r")] }, ctx, "r")).toBe(4184);
    // 10. power (case-sensitive mW vs MW)
    expect(expectBoundNumber({ predicate: "unit_convert", args: [lit(1), lit("MW"), lit("mW"), v("r")] }, ctx, "r")).toBe(1e9);
    expect(expectBoundNumber({ predicate: "unit_convert", args: [lit(1), lit("hp"), lit("watt"), v("r")] }, ctx, "r")).toBeCloseTo(745.699871582, 8);
    // 11. pressure
    expect(expectBoundNumber({ predicate: "unit_convert", args: [lit(1), lit("atm"), lit("pascal"), v("r")] }, ctx, "r")).toBe(101325);
    expect(expectBoundNumber({ predicate: "unit_convert", args: [lit(30), lit("psi"), lit("kPa"), v("r")] }, ctx, "r")).toBeCloseTo(206.842718795, 6);
    // 12. frequency
    expect(expectBoundNumber({ predicate: "unit_convert", args: [lit(2.4), lit("GHz"), lit("MHz"), v("r")] }, ctx, "r")).toBe(2400);
    expect(expectBoundNumber({ predicate: "unit_convert", args: [lit(120), lit("rpm"), lit("hz"), v("r")] }, ctx, "r")).toBe(2);
    // 13. angle
    expect(expectBoundNumber({ predicate: "unit_convert", args: [lit(180), lit("degree"), lit("radian"), v("r")] }, ctx, "r")).toBeCloseTo(Math.PI, 9);
    expect(expectBoundNumber({ predicate: "unit_convert", args: [lit(1), lit("turn"), lit("degree"), v("r")] }, ctx, "r")).toBe(360);
    // 14. data_size (strict SI vs IEC and case-sensitive b vs B)
    expect(expectBoundNumber({ predicate: "unit_convert", args: [lit(1), lit("kb"), lit("byte"), v("r")] }, ctx, "r")).toBe(1000);
    expect(expectBoundNumber({ predicate: "unit_convert", args: [lit(1), lit("kib"), lit("byte"), v("r")] }, ctx, "r")).toBe(1024);
    expect(expectBoundNumber({ predicate: "unit_convert", args: [lit(8), lit("b"), lit("B"), v("r")] }, ctx, "r")).toBe(1);
    expect(expectBoundNumber({ predicate: "unit_convert", args: [lit(1), lit("B"), lit("b"), v("r")] }, ctx, "r")).toBe(8);
    expect(expectBoundNumber({ predicate: "unit_convert", args: [lit(1), lit("MiB"), lit("KiB"), v("r")] }, ctx, "r")).toBe(1024);
    // 15. data_rate (case-sensitive b vs B)
    expect(expectBoundNumber({ predicate: "unit_convert", args: [lit(1), lit("MBps"), lit("mbps"), v("r")] }, ctx, "r")).toBe(8);
    expect(expectBoundNumber({ predicate: "unit_convert", args: [lit(1), lit("KiBps"), lit("bps"), v("r")] }, ctx, "r")).toBe(8192);
    // 16. percentage / quantity / same-currency subunits
    expect(expectBoundNumber({ predicate: "unit_convert", args: [lit(250), lit("basis_point"), lit("percent"), v("r")] }, ctx, "r")).toBe(2.5);
    expect(expectBoundNumber({ predicate: "unit_convert", args: [lit(1), lit("gross"), lit("dozen"), v("r")] }, ctx, "r")).toBe(12);
    expect(expectBoundNumber({ predicate: "unit_convert", args: [lit(250), lit("usd_cent"), lit("USD"), v("r")] }, ctx, "r")).toBe(2.5);
    expect(expectBoundNumber({ predicate: "unit_convert", args: [lit(3), lit("EUR"), lit("eur_cent"), v("r")] }, ctx, "r")).toBe(300);
    expect(expectBoundNumber({ predicate: "unit_convert", args: [lit(50), lit("gbp_pence"), lit("GBP"), v("r")] }, ctx, "r")).toBe(0.5);
  });

  it("supports ground verification and rejects below-absolute-zero and incompatible dimensions", () => {
    expectGroundTruth({ predicate: "unit_convert", args: [lit(230), lit("fahrenheit"), lit("celsius"), lit(110)] }, ctx, "true");
    expectGroundTruth({ predicate: "unit_convert", args: [lit(230), lit("fahrenheit"), lit("celsius"), lit(100)] }, ctx, "false");

    // Below absolute zero -> K3 unknown
    expectUnknown({ predicate: "unit_convert", args: [lit(-300), lit("celsius"), lit("kelvin"), v("r")] }, ctx);
    expectUnknown({ predicate: "unit_convert", args: [lit(-300), lit("celsius"), lit("celsius"), v("r")] }, ctx);
    expectUnknown({ predicate: "unit_convert", args: [lit(-500), lit("fahrenheit"), lit("celsius"), v("r")] }, ctx);
    expectUnknown({ predicate: "unit_convert", args: [lit(-1), lit("kelvin"), lit("celsius"), v("r")] }, ctx);

    // Incompatible dimensions & unknown units -> K3 unknown
    expectUnknown({ predicate: "unit_convert", args: [lit(5), lit("kg"), lit("m"), v("r")] }, ctx);
    expectUnknown({ predicate: "unit_convert", args: [lit(10), lit("celsius"), lit("second"), v("r")] }, ctx);
    expectUnknown({ predicate: "unit_convert", args: [lit(10), lit("percent"), lit("dozen"), v("r")] }, ctx);
    expectUnknown({ predicate: "unit_convert", args: [lit(10), lit("furlong"), lit("m"), v("r")] }, ctx);
  });

  it("never hardcodes FX and converts cross-currency only with explicit fx_rate facts", () => {
    expectUnknown({ predicate: "unit_convert", args: [lit(10), lit("USD"), lit("EUR"), v("r")] }, ctx);

    const fxCtx = makeContext({
      extraFacts: [
        {
          id: "fx.usd.eur",
          predicate: "fx_rate",
          args: [lit("USD"), lit("EUR"), lit(0.92)],
          layer: "l3_task",
          evidenceGrade: "observed_fact"
        },
        {
          id: "fx.usd.jpy",
          predicate: "fx_rate",
          args: [lit("USD"), lit("JPY"), lit(150)],
          layer: "l3_task",
          evidenceGrade: "observed_fact"
        },
        {
          id: "fx.bogus.physical",
          predicate: "fx_rate",
          args: [lit("kg"), lit("m"), lit(2)],
          layer: "l3_task",
          evidenceGrade: "observed_fact"
        }
      ]
    });

    expect(expectBoundNumber({ predicate: "unit_convert", args: [lit(10), lit("USD"), lit("EUR"), v("r")] }, fxCtx, "r")).toBe(9.2);
    expect(expectBoundNumber({ predicate: "unit_convert", args: [lit(1000), lit("usd_cent"), lit("eur_cent"), v("r")] }, fxCtx, "r")).toBe(920);
    expect(expectBoundNumber({ predicate: "unit_convert", args: [lit(10), lit("USD"), lit("JPY"), v("r")] }, fxCtx, "r")).toBe(1500);

    // Also resolves explicit fx_rate from KB facts and working-memory observations
    const kbFxCtx = makeContext({
      kbFacts: [
        {
          id: "fx.kb.gbp.usd",
          predicate: "fx_rate",
          args: [lit("GBP"), lit("USD"), lit(1.25)],
          layer: "l2_5_workspace",
          evidenceGrade: "validated"
        }
      ],
      observations: [
        {
          id: "obs.fx.eur.gbp",
          predicate: "fx_rate",
          args: [lit("EUR"), lit("GBP"), lit(0.85)],
          truth: "true",
          evidenceGrade: "observed_fact",
          observedAtMs: 0,
          stepIndex: 0
        }
      ]
    });
    expect(expectBoundNumber({ predicate: "unit_convert", args: [lit(4), lit("GBP"), lit("USD"), v("r")] }, kbFxCtx, "r")).toBe(5);
    expect(expectBoundNumber({ predicate: "unit_convert", args: [lit(100), lit("EUR"), lit("GBP"), v("r")] }, kbFxCtx, "r")).toBe(85);
    // Directional: EUR -> USD has no explicit fx_rate fact
    expectUnknown({ predicate: "unit_convert", args: [lit(10), lit("EUR"), lit("USD"), v("r")] }, fxCtx);
    // Physical dimensions cannot be overridden by fx_rate
    expectUnknown({ predicate: "unit_convert", args: [lit(5), lit("kg"), lit("m"), v("r")] }, fxCtx);

    const negatedFxCtx = makeContext({
      extraFacts: [
        {
          id: "fx.usd.eur.pos",
          predicate: "fx_rate",
          args: [lit("USD"), lit("EUR"), lit(0.92)],
          layer: "l3_task",
          evidenceGrade: "observed_fact",
          truth: "true"
        },
        {
          id: "fx.usd.eur.neg",
          predicate: "fx_rate",
          args: [lit("USD"), lit("EUR"), lit(0.92)],
          layer: "l3_task",
          evidenceGrade: "observed_fact",
          truth: "false"
        }
      ]
    });
    expectUnknown({ predicate: "unit_convert", args: [lit(10), lit("USD"), lit("EUR"), v("r")] }, negatedFxCtx);
  });
});

describe("compute-builtins: temporal_rel", () => {
  const ctx = makeContext();

  it("evaluates all 14 Allen interval relations on numeric and ISO-8601 UTC/offset intervals", () => {
    expectGroundTruth({ predicate: "temporal_rel", args: [lit("before"), lit(1), lit(5), lit(6), lit(10)] }, ctx, "true");
    expectGroundTruth({ predicate: "temporal_rel", args: [lit("before"), lit(1), lit(5), lit(5), lit(10)] }, ctx, "false");
    expectGroundTruth({ predicate: "temporal_rel", args: [lit("after"), lit(6), lit(10), lit(1), lit(5)] }, ctx, "true");
    expectGroundTruth({ predicate: "temporal_rel", args: [lit("meets"), lit(1), lit(5), lit(5), lit(10)] }, ctx, "true");
    expectGroundTruth({ predicate: "temporal_rel", args: [lit("met_by"), lit(5), lit(10), lit(1), lit(5)] }, ctx, "true");
    expectGroundTruth({ predicate: "temporal_rel", args: [lit("overlaps"), lit(1), lit(6), lit(4), lit(10)] }, ctx, "true");
    expectGroundTruth({ predicate: "temporal_rel", args: [lit("overlapped_by"), lit(4), lit(10), lit(1), lit(6)] }, ctx, "true");
    expectGroundTruth({ predicate: "temporal_rel", args: [lit("during"), lit(3), lit(7), lit(1), lit(10)] }, ctx, "true");
    expectGroundTruth({ predicate: "temporal_rel", args: [lit("contains_interval"), lit(1), lit(10), lit(3), lit(7)] }, ctx, "true");
    expectGroundTruth({ predicate: "temporal_rel", args: [lit("starts"), lit(1), lit(5), lit(1), lit(10)] }, ctx, "true");
    expectGroundTruth({ predicate: "temporal_rel", args: [lit("started_by"), lit(1), lit(10), lit(1), lit(5)] }, ctx, "true");
    expectGroundTruth({ predicate: "temporal_rel", args: [lit("finishes"), lit(5), lit(10), lit(1), lit(10)] }, ctx, "true");
    expectGroundTruth({ predicate: "temporal_rel", args: [lit("finished_by"), lit(1), lit(10), lit(5), lit(10)] }, ctx, "true");
    expectGroundTruth({ predicate: "temporal_rel", args: [lit("equals"), lit(2), lit(8), lit(2), lit(8)] }, ctx, "true");
    expectGroundTruth({ predicate: "temporal_rel", args: [lit("intersects"), lit(1), lit(5), lit(5), lit(10)] }, ctx, "true");
    expectGroundTruth({ predicate: "temporal_rel", args: [lit("intersects"), lit(1), lit(4), lit(5), lit(10)] }, ctx, "false");

    // ISO-8601 UTC & offset normalization
    expectGroundTruth(
      {
        predicate: "temporal_rel",
        args: [
          lit("equals"),
          lit("2026-06-01T12:00:00Z"),
          lit("2026-06-01T13:00:00Z"),
          lit("2026-06-01T14:00:00+02:00"),
          lit("2026-06-01T15:00:00+02:00")
        ]
      },
      ctx,
      "true"
    );
    expectGroundTruth(
      {
        predicate: "temporal_rel",
        args: [lit("during"), lit("2024-02-29"), lit("2024-03-01"), lit("2024-02-01"), lit("2024-04-01")]
      },
      ctx,
      "true"
    );
  });

  it("rejects inverted intervals, mixed types, and timezone-less datetimes as K3 unknown", () => {
    expectUnknown({ predicate: "temporal_rel", args: [lit("before"), lit(10), lit(5), lit(20), lit(30)] }, ctx);
    expectUnknown({ predicate: "temporal_rel", args: [lit("before"), lit(1), lit(5), lit(30), lit(20)] }, ctx);
    expectUnknown(
      {
        predicate: "temporal_rel",
        args: [lit("before"), lit(100), lit(200), lit("2026-01-01"), lit("2026-01-02")]
      },
      ctx
    );
    expectUnknown(
      {
        predicate: "temporal_rel",
        args: [
          lit("before"),
          lit("2026-01-01T12:00:00"),
          lit("2026-01-01T13:00:00"),
          lit("2026-01-01T14:00:00Z"),
          lit("2026-01-01T15:00:00Z")
        ]
      },
      ctx
    );
    expectUnknown(
      {
        predicate: "temporal_rel",
        args: [lit("before"), lit("2025-02-29"), lit("2025-03-01"), lit("2025-03-02"), lit("2025-03-03")]
      },
      ctx
    );
    expectUnknown({ predicate: "temporal_rel", args: [lit("unknown_rel"), lit(1), lit(2), lit(3), lit(4)] }, ctx);
  });
});

describe("compute-builtins: spatial_distance", () => {
  const ctx = makeContext();

  it("computes 2D and 3D Euclidean distance within matching reference frames", () => {
    expect(
      expectBoundNumber(
        {
          predicate: "spatial_distance",
          args: [lit(0), lit(0), lit(3), lit(4), lit("world_stationary"), lit("world_stationary"), v("d")]
        },
        ctx,
        "d"
      )
    ).toBe(5);

    expect(
      expectBoundNumber(
        {
          predicate: "spatial_distance",
          args: [
            lit(1),
            lit(2),
            lit(3),
            lit(4),
            lit(6),
            lit(15),
            lit("world_stationary"),
            lit("world_stationary"),
            v("d")
          ]
        },
        ctx,
        "d"
      )
    ).toBe(13);

    expectGroundTruth(
      {
        predicate: "spatial_distance",
        args: [lit(0), lit(0), lit(3), lit(4), lit("world_stationary"), lit("world_stationary"), lit(5)]
      },
      ctx,
      "true"
    );
    expectGroundTruth(
      {
        predicate: "spatial_distance",
        args: [lit(0), lit(0), lit(3), lit(4), lit("world_stationary"), lit("world_stationary"), lit(6)]
      },
      ctx,
      "false"
    );
  });

  it("returns K3 unknown on mismatched reference frames, bad coordinates, or wrong arity", () => {
    expectUnknown(
      {
        predicate: "spatial_distance",
        args: [lit(0), lit(0), lit(3), lit(4), lit("observer_relative"), lit("world_stationary"), v("d")]
      },
      ctx
    );
    expectUnknown(
      {
        predicate: "spatial_distance",
        args: [
          lit(0),
          lit(0),
          lit(0),
          lit(1),
          lit(1),
          lit(1),
          lit("attached_to_node:n1"),
          lit("attached_to_node:n2"),
          v("d")
        ]
      },
      ctx
    );
    expectUnknown(
      {
        predicate: "spatial_distance",
        args: [lit(Number.NaN), lit(0), lit(3), lit(4), lit("world_stationary"), lit("world_stationary"), v("d")]
      },
      ctx
    );
    expectUnknown(
      {
        predicate: "spatial_distance",
        args: [lit(0), lit(0), lit(3), lit(4), lit(""), lit(""), v("d")]
      },
      ctx
    );
    expectUnknown(
      {
        predicate: "spatial_distance",
        args: [lit(0), lit(0), lit(0), lit(3), lit(4), lit("world_stationary"), lit("world_stationary"), v("d")]
      },
      ctx
    );
  });
});

describe("compute-builtins: format_valid", () => {
  const ctx = makeContext();

  it("validates email, neutral RFC 3986 uri, uuid, semver, iso_date, iso_datetime, mime, and json", () => {
    // email
    expectGroundTruth({ predicate: "format_valid", args: [lit("email"), lit("operator+lab1@telemetry.org")] }, ctx, "true");
    expectGroundTruth({ predicate: "format_valid", args: [lit("email"), lit("bad..dot@telemetry.org")] }, ctx, "false");
    expectGroundTruth({ predicate: "format_valid", args: [lit("email"), lit("missing-tld@localhost")] }, ctx, "false");

    // uri (RFC 3986 neutral schemes)
    expectGroundTruth({ predicate: "format_valid", args: [lit("uri"), lit("urn:isbn:0451450523")] }, ctx, "true");
    expectGroundTruth({ predicate: "format_valid", args: [lit("uri"), lit("file:///var/data/model.fxkm")] }, ctx, "true");
    expectGroundTruth({ predicate: "format_valid", args: [lit("uri"), lit("mqtt://broker.local:1883/sensors/t1")] }, ctx, "true");
    expectGroundTruth({ predicate: "format_valid", args: [lit("uri"), lit("grpc://[::1]:50051/compute.Service")] }, ctx, "true");
    expectGroundTruth({ predicate: "format_valid", args: [lit("uri"), lit("ros://nav@robot-1:11311/pose%20state")] }, ctx, "true");
    expectGroundTruth({ predicate: "format_valid", args: [lit("uri"), lit("mqtt://broker.local:70000/badport")] }, ctx, "false");
    expectGroundTruth({ predicate: "format_valid", args: [lit("uri"), lit("mqtt://:1883/nohost")] }, ctx, "false");
    expectGroundTruth({ predicate: "format_valid", args: [lit("uri"), lit("urn:has space")] }, ctx, "false");
    expectGroundTruth({ predicate: "format_valid", args: [lit("uri"), lit("urn:bad%ZZescape")] }, ctx, "false");

    // uuid
    expectGroundTruth({ predicate: "format_valid", args: [lit("uuid"), lit("550e8400-e29b-41d4-a716-446655440000")] }, ctx, "true");
    expectGroundTruth({ predicate: "format_valid", args: [lit("uuid"), lit("550e8400-e29b-41d4-a716-44665544000g")] }, ctx, "false");
    expectGroundTruth({ predicate: "format_valid", args: [lit("uuid"), lit("not-a-uuid")] }, ctx, "false");

    // semver (strict 2.0.0)
    expectGroundTruth({ predicate: "format_valid", args: [lit("semver"), lit("1.2.3")] }, ctx, "true");
    expectGroundTruth({ predicate: "format_valid", args: [lit("semver"), lit("0.0.0-alpha.1+build.2026")] }, ctx, "true");
    expectGroundTruth({ predicate: "format_valid", args: [lit("semver"), lit("1.2.3-01a")] }, ctx, "true");
    expectGroundTruth({ predicate: "format_valid", args: [lit("semver"), lit("1.02.3")] }, ctx, "false");
    expectGroundTruth({ predicate: "format_valid", args: [lit("semver"), lit("1.2.3-01")] }, ctx, "false");
    expectGroundTruth({ predicate: "format_valid", args: [lit("semver"), lit("1.2.3+")] }, ctx, "false");
    expectGroundTruth({ predicate: "format_valid", args: [lit("semver"), lit("v1.2.3")] }, ctx, "false");

    // iso_date (Gregorian leap years)
    expectGroundTruth({ predicate: "format_valid", args: [lit("iso_date"), lit("2024-02-29")] }, ctx, "true");
    expectGroundTruth({ predicate: "format_valid", args: [lit("iso_date"), lit("2025-02-29")] }, ctx, "false");
    expectGroundTruth({ predicate: "format_valid", args: [lit("iso_date"), lit("2000-02-29")] }, ctx, "true");
    expectGroundTruth({ predicate: "format_valid", args: [lit("iso_date"), lit("1900-02-29")] }, ctx, "false");
    expectGroundTruth({ predicate: "format_valid", args: [lit("iso_date"), lit("2026-04-31")] }, ctx, "false");

    // iso_datetime (strict UTC/offset)
    expectGroundTruth({ predicate: "format_valid", args: [lit("iso_datetime"), lit("2026-03-15T08:30:00Z")] }, ctx, "true");
    expectGroundTruth({ predicate: "format_valid", args: [lit("iso_datetime"), lit("2026-03-15T08:30:00.125-05:00")] }, ctx, "true");
    expectGroundTruth({ predicate: "format_valid", args: [lit("iso_datetime"), lit("2026-03-15T08:30:00")] }, ctx, "false");
    expectGroundTruth({ predicate: "format_valid", args: [lit("iso_datetime"), lit("2025-02-29T00:00:00Z")] }, ctx, "false");

    // mime
    expectGroundTruth({ predicate: "format_valid", args: [lit("mime"), lit("application/json")] }, ctx, "true");
    expectGroundTruth({ predicate: "format_valid", args: [lit("mime"), lit('text/plain; charset="utf-8"')] }, ctx, "true");
    expectGroundTruth({ predicate: "format_valid", args: [lit("mime"), lit("application/vnd.fluxiq+json; version=2")] }, ctx, "true");
    expectGroundTruth({ predicate: "format_valid", args: [lit("mime"), lit("application/json/extra")] }, ctx, "false");
    expectGroundTruth({ predicate: "format_valid", args: [lit("mime"), lit("text/plain; broken")] }, ctx, "false");

    // json
    expectGroundTruth({ predicate: "format_valid", args: [lit("json"), lit('{"ok":true,"items":[1,2,3]}')] }, ctx, "true");
    expectGroundTruth({ predicate: "format_valid", args: [lit("json"), lit("{bad json}")] }, ctx, "false");
  });

  it("enforces ReDoS length bounds cleanly and returns K3 unknown for bad kind or non-string", () => {
    const longLocal = `${"a".repeat(MAX_FORMAT_LEN)}@example.org`;
    const longSemver = `1.2.3-${"a.".repeat(MAX_FORMAT_LEN)}`;
    const longUri = `urn:${"a".repeat(MAX_FORMAT_LEN + 10)}`;
    const longJson = `[${"1,".repeat(Math.floor(MAX_JSON_LEN / 2))}1]`;

    const startedAt = performance.now();
    expectGroundTruth({ predicate: "format_valid", args: [lit("email"), lit(longLocal)] }, ctx, "false");
    expectGroundTruth({ predicate: "format_valid", args: [lit("semver"), lit(longSemver)] }, ctx, "false");
    expectGroundTruth({ predicate: "format_valid", args: [lit("uri"), lit(longUri)] }, ctx, "false");
    expectGroundTruth({ predicate: "format_valid", args: [lit("json"), lit(longJson)] }, ctx, "false");
    expect(performance.now() - startedAt).toBeLessThan(100);

    // Unknown kind or non-string / unbound -> K3 unknown ([])
    expectUnknown({ predicate: "format_valid", args: [lit("phone_number"), lit("+15551234567")] }, ctx);
    expectUnknown({ predicate: "format_valid", args: [lit("email"), lit(12345)] }, ctx);
    expectUnknown({ predicate: "format_valid", args: [lit("email"), v("x")] }, ctx);
    expectUnknown({ predicate: "format_valid", args: [v("k"), lit("1.2.3")] }, ctx);
  });
});
