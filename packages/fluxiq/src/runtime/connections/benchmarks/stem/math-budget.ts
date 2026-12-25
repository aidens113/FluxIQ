import {
  knowledgePackSchema,
  type ConditionClause,
  type FactAtom,
  type FactTerm,
  type GoalSpec,
  type KnowledgePack
} from "@fluxiq/contracts/connections";
import {
  defineEnvironment,
  environmentNodeId,
  z,
  type Environment,
  type EnvironmentAction,
  type EnvironmentNodeAttributes,
  type EnvironmentNodeIdentity,
  type EnvironmentView
} from "@fluxiq/contracts/environment-nodes";
import {
  compileSymbolicTraceToFlow,
  createSymbolicStepIdentityRecord,
  replayCompiledSymbolicFlow,
  verifyCompiledFlowOffline,
  type CompiledSymbolicFlow,
  type SymbolicRecordedStep
} from "../../flow-compiler/index.ts";
import { runStratifiedInference, unifyAtom } from "../../inference/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { decideNextSymbolicStep, runSymbolicBenchmarkLoop } from "../../planner/index.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";
import { SyntheticWorld, type SyntheticBenchmarkScenario, type SyntheticWorldSpec } from "../simulator.ts";

const supplyManifestAttributes = {
  role: { weight: 3, compare: "exact" },
  label: { weight: 3, compare: "text" },
  itemType: { weight: 2, compare: "exact" },
  container: { weight: 2, compare: "exact" },
  massLb: { state: true },
  volumeFlOz: { state: true },
  targetMassKg: { state: true },
  toleranceKg: { state: true },
  quantity: { state: true },
  unitPrice: { state: true },
  status: { state: true },
  disabled: { state: true, modelFormat: "flag" },
  internalTag: { weight: 1, showToModel: false }
} satisfies EnvironmentNodeAttributes;

const supplyManifestIdentity = {
  idFrom: ["role", "label", "itemType", "container", "internalTag"],
  sameNodeAt: 0.7,
  ambiguousWithin: 0.1
} satisfies EnvironmentNodeIdentity;

const mathBudgetActions = {
  select_supply: {
    description: "Select a qualified, approved supply package meeting mass tolerance and total cost rules.",
    params: z.object({ target: environmentNodeId() }),
    returns: "view"
  }
} satisfies Record<string, EnvironmentAction>;

export type StemMathBudgetActions = typeof mathBudgetActions;
export type StemMathBudgetEnvironment = Environment<StemMathBudgetActions>;

const lit = (value: string | number | boolean | null): FactTerm => ({ kind: "literal", value });
const v = (name: string, valueType?: string): FactTerm =>
  valueType !== undefined ? { kind: "variable", name, valueType } : { kind: "variable", name };
const atom = (predicate: string, ...args: FactTerm[]): FactAtom => ({ predicate, args });
const clause = (factAtom: FactAtom, expectedTruth?: "true" | "false" | "unknown"): ConditionClause =>
  expectedTruth !== undefined ? { atom: factAtom, expectedTruth } : { atom: factAtom };

const baseProvenance = (sourceId: string, specificity: number) => ({
  supportCount: 4,
  distinctContextCount: 3,
  logicalCounterexampleCount: 0,
  environmentFaultCount: 0,
  specificity,
  recencyMs: 1_000,
  linguisticMatchStrength: 1,
  supportIds: [sourceId],
  logicalCounterexampleIds: [],
  source: "benchmark.stem_math_budget"
});

/** Domain-neutral L1/L2 knowledge pack for Benchmark 11 (mereology, set exclusion, units, arithmetic). */
export function buildStemMathBudgetPack(): KnowledgePack {
  return knowledgePackSchema.parse({
    schemaVersion: "1.0.0",
    id: "fluxiq.bench.stem-math-budget",
    version: "1.0.0",
    name: "STEM Math, Mereology & Budget Benchmark Pack",
    layer: "l2_environment",
    description: "3-hop part_of/contains hierarchy, set/tier disjoint exclusion, unit conversions, and arithmetic tolerance rules.",
    facts: [
      { id: "b11.part.tray_crate", predicate: "part_of", args: [lit("supply_tray_a"), lit("crate_north")], layer: "l2_environment", evidenceGrade: "validated" },
      { id: "b11.contains.sector_crate", predicate: "contains", args: [lit("sector_alpha"), lit("crate_north")], layer: "l2_environment", evidenceGrade: "validated" },
      { id: "b11.part.sector_facility", predicate: "part_of", args: [lit("sector_alpha"), lit("facility_core")], layer: "l2_environment", evidenceGrade: "validated" },
      { id: "b11.sub.gold_approved", predicate: "subset_of", args: [lit("gold_tier"), lit("approved_set")], layer: "l2_environment", evidenceGrade: "validated" },
      { id: "b11.sub.approved_pool", predicate: "subset_of", args: [lit("approved_set"), lit("eligible_pool")], layer: "l2_environment", evidenceGrade: "validated" },
      { id: "b11.disj.pos_neg", predicate: "disjoint_with", args: [lit("positive_number"), lit("negative_number")], layer: "l1_global", evidenceGrade: "promoted" },
      { id: "b11.disj.tier", predicate: "disjoint_with", args: [lit("restricted_tier"), lit("approved_tier")], layer: "l2_environment", evidenceGrade: "validated" },
      { id: "b11.disj.set", predicate: "disjoint_with", args: [lit("restricted_set"), lit("approved_set")], layer: "l2_environment", evidenceGrade: "validated" },
      { id: "b11.isa.restricted", predicate: "is_a", args: [lit("restricted_item_type"), lit("restricted_tier")], layer: "l2_environment", evidenceGrade: "validated" },
      { id: "b11.isa.approved", predicate: "is_a", args: [lit("approved_item_type"), lit("approved_tier")], layer: "l2_environment", evidenceGrade: "validated" },
      { id: "b11.mem.bad", predicate: "member_of", args: [lit("item_bad"), lit("restricted_set")], layer: "l2_environment", evidenceGrade: "validated" },
      { id: "b11.mem.good", predicate: "member_of", args: [lit("item_good"), lit("gold_tier")], layer: "l2_environment", evidenceGrade: "validated" }
    ],
    lexicon: [],
    rules: [
      {
        kind: "fact",
        id: "b11.fact.located_in_core",
        stratum: 0,
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: baseProvenance("b11.fact.located_in_core", 2),
        when: [
          clause(atom("node_attr", v("$item", "nodeId"), lit("container"), v("$cont", "string"))),
          clause(atom("part_of", v("$cont", "string"), lit("facility_core")))
        ],
        assert: atom("supply_in_facility", v("$item", "nodeId"))
      },
      {
        kind: "fact",
        id: "b11.fact.tier_approved",
        stratum: 0,
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: baseProvenance("b11.fact.tier_approved", 2),
        when: [
          clause(atom("node_attr", v("$item", "nodeId"), lit("itemType"), v("$type", "string"))),
          clause(atom("is_a", v("$type", "string"), lit("approved_tier")), "true")
        ],
        assert: atom("supply_tier_approved", v("$item", "nodeId"))
      },
      {
        kind: "fact",
        id: "b11.fact.tier_excluded",
        stratum: 0,
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: baseProvenance("b11.fact.tier_excluded", 2),
        when: [
          clause(atom("node_attr", v("$item", "nodeId"), lit("itemType"), v("$type", "string"))),
          clause(atom("is_a", v("$type", "string"), lit("approved_tier")), "false")
        ],
        assert: atom("supply_tier_excluded", v("$item", "nodeId"))
      },
      {
        kind: "fact",
        id: "b11.fact.metrics_valid",
        stratum: 0,
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: baseProvenance("b11.fact.metrics_valid", 9),
        when: [
          clause(atom("node_attr", v("$item", "nodeId"), lit("massLb"), v("$lb", "number"))),
          clause(atom("node_attr", v("$item", "nodeId"), lit("volumeFlOz"), v("$flOz", "number"))),
          clause(atom("node_attr", v("$item", "nodeId"), lit("targetMassKg"), v("$targetKg", "number"))),
          clause(atom("node_attr", v("$item", "nodeId"), lit("toleranceKg"), v("$tolKg", "number"))),
          clause(atom("node_attr", v("$item", "nodeId"), lit("quantity"), v("$qty", "number"))),
          clause(atom("node_attr", v("$item", "nodeId"), lit("unitPrice"), v("$price", "number"))),
          clause(atom("unit_convert", v("$lb", "number"), lit("lb"), lit("kg"), v("$kg", "number"))),
          clause(atom("unit_convert", v("$flOz", "number"), lit("fl_oz"), lit("ml"), v("$ml", "number"))),
          clause(atom("math_eval", lit("within_tolerance"), v("$kg", "number"), v("$targetKg", "number"), v("$tolKg", "number")), "true"),
          clause(atom("math_eval", lit("delta"), v("$kg", "number"), v("$targetKg", "number"), v("$delta", "number"))),
          clause(atom("math_eval", lit("mul"), v("$qty", "number"), v("$price", "number"), v("$subtotal", "number"))),
          clause(atom("math_eval", lit("percent_of"), lit(10), v("$subtotal", "number"), v("$fee", "number"))),
          clause(atom("math_eval", lit("add"), v("$subtotal", "number"), v("$fee", "number"), v("$total", "number"))),
          clause(atom("math_eval", lit("lte"), v("$total", "number"), lit(200)), "true")
        ],
        assert: atom("supply_metrics_qualified", v("$item", "nodeId"), v("$total", "number"), v("$ml", "number"), v("$delta", "number"))
      },
      {
        kind: "fact",
        id: "b11.fact.qualified_supply",
        stratum: 1,
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: baseProvenance("b11.fact.qualified_supply", 4),
        when: [
          clause(atom("supply_in_facility", v("$item", "nodeId"))),
          clause(atom("supply_tier_approved", v("$item", "nodeId"))),
          clause(atom("supply_tier_excluded", v("$item", "nodeId")), "unknown"),
          clause(atom("supply_metrics_qualified", v("$item", "nodeId"), v("$total", "number"), v("$ml", "number"), v("$delta", "number")))
        ],
        assert: atom("qualified_supply", v("$item", "nodeId"))
      },
      {
        kind: "transition",
        id: "b11.trans.select_qualified",
        name: "Select qualified approved supply package",
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: baseProvenance("b11.trans.select_qualified", 3),
        when: [
          clause(atom("qualified_supply", v("$item", "nodeId"))),
          clause(atom("offers_action", v("$item", "nodeId"), lit("select_supply")))
        ],
        do: { action: "select_supply", target: v("$item", "nodeId") },
        expect: [{ kind: "context_changed", field: "screen", expectedValue: lit("selection_confirmed") }],
        safety: "reversible"
      }
    ]
  });
}

/** Benchmark 11 scenario: Math, mereology, K3 set exclusion, and mixed-unit budget tolerance. */
export function createStemMathBudgetBenchmark(): SyntheticBenchmarkScenario<StemMathBudgetActions> {
  const environment: StemMathBudgetEnvironment = defineEnvironment({
    id: "synthetic-stem-math-budget",
    title: "STEM Math, Mereology & Tolerance Benchmark",
    runtime: "synthetic-stem-math-budget",
    attributes: supplyManifestAttributes,
    identity: supplyManifestIdentity,
    actions: mathBudgetActions,
    guidance: {
      instructions: "Select the supply package located in facility_core, in an approved tier, within mass tolerance, and inside total cost."
    },
    words: { view: "manifest", node: "package" }
  });

  const manifestView: EnvironmentView = {
    settled: true,
    context: { screen: "manifest_view" },
    nodes: [
      {
        ref: "item_bad",
        attributes: {
          role: "supply_package",
          label: "Restricted Alloy Vial",
          itemType: "restricted_item_type",
          container: "supply_tray_a",
          massLb: 10,
          volumeFlOz: 10,
          targetMassKg: 4.5,
          toleranceKg: 0.1,
          quantity: 2,
          unitPrice: 40,
          status: "available",
          internalTag: "pkg-restricted"
        },
        actions: ["select_supply"]
      },
      {
        ref: "item_over_tol",
        attributes: {
          role: "supply_package",
          label: "Heavy Approved Vial",
          itemType: "approved_item_type",
          container: "supply_tray_a",
          massLb: 15,
          volumeFlOz: 10,
          targetMassKg: 4.5,
          toleranceKg: 0.1,
          quantity: 2,
          unitPrice: 40,
          status: "available",
          internalTag: "pkg-heavy"
        },
        actions: ["select_supply"]
      },
      {
        ref: "item_over_cost",
        attributes: {
          role: "supply_package",
          label: "Costly Approved Vial",
          itemType: "approved_item_type",
          container: "supply_tray_a",
          massLb: 10,
          volumeFlOz: 10,
          targetMassKg: 4.5,
          toleranceKg: 0.1,
          quantity: 5,
          unitPrice: 50,
          status: "available",
          internalTag: "pkg-costly"
        },
        actions: ["select_supply"]
      },
      {
        ref: "item_good",
        attributes: {
          role: "supply_package",
          label: "Approved Balanced Vial",
          itemType: "approved_item_type",
          container: "supply_tray_a",
          massLb: 10,
          volumeFlOz: 10,
          targetMassKg: 4.5,
          toleranceKg: 0.1,
          quantity: 3,
          unitPrice: 50,
          status: "available",
          internalTag: "pkg-good"
        },
        actions: ["select_supply"]
      }
    ]
  };

  const confirmedView: EnvironmentView = {
    settled: true,
    context: { screen: "selection_confirmed" },
    nodes: [
      {
        ref: "confirmed_pkg",
        attributes: {
          role: "summary",
          label: "Selected Approved Balanced Vial",
          itemType: "approved_item_type",
          container: "supply_tray_a",
          status: "selected",
          internalTag: "pkg-good-confirmed"
        }
      }
    ]
  };

  const worldSpec: SyntheticWorldSpec = {
    screens: { manifest_view: manifestView, selection_confirmed: confirmedView },
    start: "manifest_view",
    initialState: { selectedRef: "" },
    transitions: [
      {
        from: "manifest_view",
        action: "select_supply",
        targetRef: "item_good",
        resolve: () => ({ nextScreen: "selection_confirmed", setState: { selectedRef: "item_good" } })
      },
      {
        from: "manifest_view",
        action: "select_supply",
        targetRef: ["item_bad", "item_over_tol", "item_over_cost"],
        resolve: ({ targetRef }) => ({ error: `Disqualified supply package selected: ${String(targetRef)}.` })
      }
    ]
  };

  return {
    id: "stem_math_budget_and_tolerance",
    title: "STEM Math, Mereology, Set Exclusion & Unit-Normalized Arithmetic",
    description: "Validates 3-hop part_of/contains, member_of+subset_of, disjoint_with K3 false exclusion, mixed units, math_eval, and K3 unknown on domain errors.",
    environment,
    worldSpec,
    goldenPath: [{ action: "select_supply", params: { target: "item_good" } }],
    expectedFinalScreen: "selection_confirmed"
  };
}

/** Observed acceptance metrics for Benchmark 11. */
export type StemMathBudgetReport = {
  readonly status: string;
  readonly selectedRef: string;
  readonly llmCalls: 0;
  readonly warmMedianMs: number;
  readonly warmStepTotalMs: number;
  readonly partOf3HopTruth: string;
  readonly contains3HopTruth: string;
  readonly memberOfSubsetTruth: string;
  readonly isARestrictedApprovedTruth: string;
  readonly memberOfBadApprovedTruth: string;
  readonly disjointPositiveNegativeTruth: string;
  readonly divByZeroTruth: string;
  readonly incompatibleUnitTruth: string;
  readonly lbToKg: number | undefined;
  readonly flOzToMl: number | undefined;
  readonly mathSubtotal: number | undefined;
  readonly mathPercentOf: number | undefined;
  readonly mathDelta: number | undefined;
  readonly withinToleranceTruth: string;
  readonly excludedDerived: boolean;
  readonly offlineVerified: boolean;
  readonly replayReasoningDecisions: number;
};

function computeMedian(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length === 0) return 0;
  return sorted.length % 2 === 1 ? (sorted[mid] ?? 0) : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

/** Executes Benchmark 11 end-to-end with K3 proofs, Flow offline verification, replay, and latency measurement. */
export async function runStemMathBudgetBenchmark(timingIterations = 15): Promise<StemMathBudgetReport> {
  const scenario = createStemMathBudgetBenchmark();
  const pack = buildStemMathBudgetPack();
  const kb = compileKnowledgeBase([pack], scenario.environment);
  const world = new SyntheticWorld(scenario.environment, scenario.worldSpec);

  const goal: GoalSpec = {
    id: "select-qualified-supply",
    kind: "achieve_facts",
    facts: [clause(atom("node_attr", v("$s", "nodeId"), lit("status"), lit("selected")))]
  };

  const startView = world.currentView();
  const wm = ingestEnvironmentView({ environment: scenario.environment, view: startView, viewSequence: 0, observedAtMs: 0 });
  const inf = runStratifiedInference({ kb, workingMemory: wm });
  const ctx = {
    kb,
    workingMemory: wm,
    derivedFacts: inf.derivedFacts,
    derivedFactsByPredicate: inf.derivedFactsByPredicate,
    extraFacts: inf.extraFacts,
    inputBindings: Object.freeze({})
  };

  const truthOf = (factAtom: FactAtom): string => {
    const pos = unifyAtom(factAtom, ctx, {}, "true");
    if (pos.length > 0) return "true";
    const neg = unifyAtom(factAtom, ctx, {}, "false");
    if (neg.length > 0) return "false";
    return "unknown";
  };

  const numResult = (factAtom: FactAtom): number | undefined => {
    const matches = unifyAtom(factAtom, ctx, {}, "true");
    const last = matches[0]?.bindings.$res;
    return last?.kind === "literal" && typeof last.value === "number" ? last.value : undefined;
  };

  // Warmup + timed decision latency (both decide-only and full inference+decide)
  decideNextSymbolicStep({ kb, workingMemory: wm, inferenceState: inf, goal, history: [], dataReturned: [], nowMs: 0, environment: scenario.environment });
  const decideTimings: number[] = [];
  const stepTotalTimings: number[] = [];
  for (let i = 0; i < timingIterations; i += 1) {
    const t0 = performance.now();
    const stepInf = runStratifiedInference({ kb, workingMemory: wm });
    const t1 = performance.now();
    decideNextSymbolicStep({ kb, workingMemory: wm, inferenceState: stepInf, goal, history: [], dataReturned: [], nowMs: 0, environment: scenario.environment });
    const t2 = performance.now();
    decideTimings.push(t2 - t1);
    stepTotalTimings.push(t2 - t0);
  }

  const loop = runSymbolicBenchmarkLoop({ environment: scenario.environment, world, kb, goal });
  const excludedDerived = inf.derivedFacts.some((f) => f.predicate === "supply_tier_excluded");

  // Compile + offline verify + replay
  const recordings: EnvironmentView[] = [startView, world.currentView()];
  const step0Action = loop.steps[0]?.decision.action;
  const targetNode = startView.nodes.find((n) => n.ref === "item_good");
  const recordedSteps: SymbolicRecordedStep[] =
    step0Action !== undefined && targetNode !== undefined
      ? [{
          stepIndex: 0,
          action: step0Action.action,
          targetIdentityRecord: createSymbolicStepIdentityRecord(scenario.environment, targetNode),
          paramsWithoutSecrets: {},
          safety: step0Action.safety,
          beforeViewSignature: loop.steps[0]!.workingMemory.stateSignature,
          afterViewSignature: loop.steps[1]!.workingMemory.stateSignature
        }]
      : [];
  const compiled: CompiledSymbolicFlow = compileSymbolicTraceToFlow({
    flowId: "stem/math-budget",
    name: "STEM Math Budget",
    environment: scenario.environment,
    steps: recordedSteps
  });
  const offline = verifyCompiledFlowOffline({ flow: compiled, recordings, environment: scenario.environment });
  const replayWorld = new SyntheticWorld(scenario.environment, scenario.worldSpec);
  const replay = await replayCompiledSymbolicFlow({
    flow: compiled,
    environment: scenario.environment,
    captureView: () => replayWorld.currentView(),
    dispatch: (call) => replayWorld.execute(call.action, call.params)
  });

  return {
    status: loop.status,
    selectedRef: String(world.currentState().selectedRef ?? ""),
    llmCalls: 0,
    warmMedianMs: computeMedian(decideTimings),
    warmStepTotalMs: computeMedian(stepTotalTimings),
    partOf3HopTruth: truthOf(atom("part_of", lit("supply_tray_a"), lit("facility_core"))),
    contains3HopTruth: truthOf(atom("contains", lit("facility_core"), lit("supply_tray_a"))),
    memberOfSubsetTruth: truthOf(atom("member_of", lit("item_good"), lit("eligible_pool"))),
    isARestrictedApprovedTruth: truthOf(atom("is_a", lit("restricted_item_type"), lit("approved_tier"))),
    memberOfBadApprovedTruth: truthOf(atom("member_of", lit("item_bad"), lit("approved_set"))),
    disjointPositiveNegativeTruth: truthOf(atom("disjoint_with", lit("positive_number"), lit("negative_number"))),
    divByZeroTruth: truthOf(atom("math_eval", lit("div"), lit(10), lit(0), v("$res"))),
    incompatibleUnitTruth: truthOf(atom("unit_convert", lit(5), lit("kg"), lit("meter"), v("$res"))),
    lbToKg: numResult(atom("unit_convert", lit(10), lit("lb"), lit("kg"), v("$res"))),
    flOzToMl: numResult(atom("unit_convert", lit(10), lit("fl_oz"), lit("ml"), v("$res"))),
    mathSubtotal: numResult(atom("math_eval", lit("mul"), lit(3), lit(50), v("$res"))),
    mathPercentOf: numResult(atom("math_eval", lit("percent_of"), lit(10), lit(150), v("$res"))),
    mathDelta: numResult(atom("math_eval", lit("delta"), lit(4.5359237), lit(4.5), v("$res"))),
    withinToleranceTruth: truthOf(atom("math_eval", lit("within_tolerance"), lit(4.5359237), lit(4.5), lit(0.1))),
    excludedDerived,
    offlineVerified: offline.ok && replay.ok,
    replayReasoningDecisions: replay.reasoningDecisions
  };
}
