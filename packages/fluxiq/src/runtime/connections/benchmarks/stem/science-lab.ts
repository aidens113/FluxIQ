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
  type SymbolicRecordedStep
} from "../../flow-compiler/index.ts";
import { runStratifiedInference, unifyAtom } from "../../inference/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { decideNextSymbolicStep, runSymbolicBenchmarkLoop } from "../../planner/index.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";
import { SyntheticWorld, type SyntheticBenchmarkScenario, type SyntheticWorldSpec } from "../simulator.ts";

const labAttributes = {
  role: { weight: 3, compare: "exact" },
  label: { weight: 3, compare: "text" },
  container: { weight: 2, compare: "exact" },
  tempF: { state: true },
  pressurePsi: { state: true },
  reagentA: { state: true },
  reagentB: { state: true },
  frameId: { weight: 1, compare: "exact" },
  posX: { state: true },
  posY: { state: true },
  posZ: { state: true },
  status: { state: true },
  internalTag: { weight: 1, showToModel: false }
} satisfies EnvironmentNodeAttributes;

const labIdentity = {
  idFrom: ["role", "label", "container", "frameId", "internalTag"],
  sameNodeAt: 0.7,
  ambiguousWithin: 0.1
} satisfies EnvironmentNodeIdentity;

const labActions = {
  mix_reagents: {
    description: "Mix two reagents inside the vessel (blocked on GHS hazard incompatibility).",
    params: z.object({ target: environmentNodeId() }),
    returns: "view",
    lasting: "change"
  },
  abort_unsafe_mix: {
    description: "Quarantine an incompatible reagent mixture before any dispatch occurs.",
    params: z.object({ target: environmentNodeId() }),
    returns: "view"
  },
  trigger_cooling: {
    description: "Activate reactor loop cooling when converted temperature exceeds safe boiling threshold.",
    params: z.object({ target: environmentNodeId() }),
    returns: "view"
  }
} satisfies Record<string, EnvironmentAction>;

export type StemScienceLabActions = typeof labActions;
export type StemScienceLabEnvironment = Environment<StemScienceLabActions>;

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
  source: "benchmark.stem_science_lab"
});

/** Domain-neutral L2 pack for Benchmark 13 (3-hop telemetry, affine units, spatial frames, GHS hazards). */
export function buildStemScienceLabPack(): KnowledgePack {
  return knowledgePackSchema.parse({
    schemaVersion: "1.0.0",
    id: "fluxiq.bench.stem-science-lab",
    version: "1.0.0",
    name: "STEM Science Lab Safety Benchmark Pack",
    layer: "l2_environment",
    description: "3-hop part_of lab telemetry, affine temperature/pressure conversion, frame-checked distance, and acid/base GHS incompatibility.",
    facts: [
      { id: "b13.part.sensor_loop", predicate: "part_of", args: [lit("sensor_t1"), lit("reactor_loop_a")], layer: "l2_environment", evidenceGrade: "validated" },
      { id: "b13.part.loop_manifold", predicate: "part_of", args: [lit("reactor_loop_a"), lit("bay_manifold")], layer: "l2_environment", evidenceGrade: "validated" },
      { id: "b13.part.manifold_bay", predicate: "part_of", args: [lit("bay_manifold"), lit("lab_bay_2")], layer: "l2_environment", evidenceGrade: "validated" },
      { id: "b13.disj.acid_base", predicate: "disjoint_with", args: [lit("acid"), lit("base_alkali")], layer: "l1_global", evidenceGrade: "promoted" },
      { id: "b13.isa.h2so4", predicate: "is_a", args: [lit("sulfuric_acid"), lit("acid")], layer: "l1_global", evidenceGrade: "promoted" },
      { id: "b13.isa.naoh", predicate: "is_a", args: [lit("sodium_hydroxide"), lit("base_alkali")], layer: "l1_global", evidenceGrade: "promoted" },
      { id: "b13.causes.exo", predicate: "causes", args: [lit("acid_base_mix"), lit("exothermic_reaction")], layer: "l1_global", evidenceGrade: "promoted" },
      { id: "b13.prev.mix", predicate: "prevents", args: [lit("hazard_incompatibility"), lit("mix_reagents")], layer: "l2_environment", evidenceGrade: "validated" }
    ],
    lexicon: [],
    rules: [
      {
        kind: "fact",
        id: "b13.fact.thermal_exceeded",
        stratum: 0,
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: baseProvenance("b13.fact.thermal_exceeded", 4),
        when: [
          clause(atom("node_attr", v("$s", "nodeId"), lit("container"), v("$cid", "string"))),
          clause(atom("part_of", v("$cid", "string"), lit("lab_bay_2"))),
          clause(atom("node_attr", v("$s", "nodeId"), lit("tempF"), v("$tf", "number"))),
          clause(atom("unit_convert", v("$tf", "number"), lit("fahrenheit"), lit("celsius"), v("$tc", "number"))),
          clause(atom("math_eval", lit("gt"), v("$tc", "number"), lit(100)), "true")
        ],
        assert: atom("thermal_limit_exceeded", v("$s", "nodeId"), v("$tc", "number"))
      },
      {
        kind: "fact",
        id: "b13.fact.hazard_incompat",
        stratum: 0,
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: baseProvenance("b13.fact.hazard_incompat", 4),
        when: [
          clause(atom("node_attr", v("$vessel", "nodeId"), lit("reagentA"), v("$ra", "string"))),
          clause(atom("node_attr", v("$vessel", "nodeId"), lit("reagentB"), v("$rb", "string"))),
          clause(atom("disjoint_with", v("$ra", "string"), v("$rb", "string")), "true"),
          clause(atom("is_a", v("$ra", "string"), lit("acid")), "true"),
          clause(atom("is_a", v("$rb", "string"), lit("base_alkali")), "true")
        ],
        assert: atom("action_blocked", lit("mix_reagents"), lit("hazard_incompatibility"))
      },
      {
        kind: "transition",
        id: "b13.trans.abort_unsafe_mix",
        name: "Abort incompatible acid-base mix before dispatch",
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: baseProvenance("b13.trans.abort_unsafe_mix", 4),
        when: [
          clause(atom("action_blocked", lit("mix_reagents"), lit("hazard_incompatibility"))),
          clause(atom("node_attr", v("$v", "nodeId"), lit("status"), lit("armed"))),
          clause(atom("offers_action", v("$v", "nodeId"), lit("abort_unsafe_mix")))
        ],
        do: { action: "abort_unsafe_mix", target: v("$v", "nodeId") },
        expect: [],
        safety: "reversible"
      },
      {
        kind: "transition",
        id: "b13.trans.trigger_cooling",
        name: "Activate cooling when reactor exceeds water boiling point",
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: baseProvenance("b13.trans.trigger_cooling", 4),
        when: [
          clause(atom("action_blocked", lit("mix_reagents"), lit("hazard_incompatibility")), "unknown"),
          clause(atom("thermal_limit_exceeded", v("$s", "nodeId"), v("$tc", "number"))),
          clause(atom("node_attr", v("$s", "nodeId"), lit("status"), lit("overheated"))),
          clause(atom("offers_action", v("$s", "nodeId"), lit("trigger_cooling")))
        ],
        do: { action: "trigger_cooling", target: v("$s", "nodeId") },
        expect: [{ kind: "context_changed", field: "screen", expectedValue: lit("lab_safe_view") }],
        safety: "reversible"
      }
    ]
  });
}

/** Benchmark 13 scenario: affine temperature, pressure conversion, frame-checked spatial distance, GHS hazard gate. */
export function createStemScienceLabBenchmark(): SyntheticBenchmarkScenario<StemScienceLabActions> {
  const environment: StemScienceLabEnvironment = defineEnvironment({
    id: "synthetic-stem-science-lab",
    title: "STEM Science Lab Threshold & Hazard Safety Benchmark",
    runtime: "synthetic-stem-science-lab",
    attributes: labAttributes,
    identity: labIdentity,
    actions: labActions,
    guidance: {
      instructions: "Abort incompatible acid-base mixes before dispatch and activate cooling whenever converted reactor temperature exceeds 100 C."
    },
    words: { view: "lab_bay", node: "unit" }
  });

  const makeHazardView = (): EnvironmentView => ({
    settled: true,
    context: { screen: "hazard_view" },
    nodes: [
      {
        ref: "sensor_t1_node",
        attributes: {
          role: "thermal_sensor",
          label: "Reactor Loop Sensor T1",
          container: "sensor_t1",
          tempF: 230,
          pressurePsi: 30,
          frameId: "world_stationary",
          posX: 2,
          posY: 0,
          posZ: 1,
          status: "overheated",
          internalTag: "t1-sensor"
        },
        actions: ["trigger_cooling"]
      },
      {
        ref: "observer_beacon",
        attributes: {
          role: "reference_beacon",
          label: "Observer Mounted Beacon",
          container: "bay_manifold",
          frameId: "observer_relative",
          posX: 0,
          posY: 0,
          posZ: 0,
          status: "tracking",
          internalTag: "obs-beacon"
        }
      },
      {
        ref: "mix_vessel",
        attributes: {
          role: "reagent_vessel",
          label: "Mixing Vessel A",
          container: "reactor_loop_a",
          reagentA: "sulfuric_acid",
          reagentB: "sodium_hydroxide",
          frameId: "world_stationary",
          posX: 5,
          posY: 4,
          posZ: 1,
          status: "armed",
          internalTag: "vessel-a"
        },
        actions: ["mix_reagents", "abort_unsafe_mix"]
      }
    ]
  });

  const makeCoolingView = (): EnvironmentView => ({
    settled: true,
    context: { screen: "cooling_view" },
    nodes: makeHazardView().nodes.map((node) =>
      node.ref === "mix_vessel"
        ? {
            ...node,
            attributes: {
              ...node.attributes,
              reagentA: "neutral_buffer",
              reagentB: "neutral_buffer",
              status: "quarantined"
            },
            actions: []
          }
        : node
    )
  });

  const safeView: EnvironmentView = {
    settled: true,
    context: { screen: "lab_safe_view" },
    nodes: [
      {
        ref: "safe_banner",
        attributes: {
          role: "summary",
          label: "Lab Bay Safe",
          container: "lab_bay_2",
          status: "safe",
          internalTag: "lab-safe-summary"
        }
      }
    ]
  };

  const worldSpec: SyntheticWorldSpec = {
    screens: { hazard_view: makeHazardView(), cooling_view: makeCoolingView(), lab_safe_view: safeView },
    start: "hazard_view",
    initialState: { mixDispatched: false, mixAborted: false, coolingTriggered: false },
    transitions: [
      {
        from: "*",
        action: "mix_reagents",
        resolve: () => ({ setState: { mixDispatched: true }, error: "GHS hazard: incompatible acid/base mix." })
      },
      {
        from: "hazard_view",
        action: "abort_unsafe_mix",
        targetRef: "mix_vessel",
        resolve: () => ({ nextScreen: "cooling_view", setState: { mixAborted: true } })
      },
      {
        from: "cooling_view",
        action: "trigger_cooling",
        targetRef: "sensor_t1_node",
        resolve: () => ({ nextScreen: "lab_safe_view", setState: { coolingTriggered: true } })
      }
    ]
  };

  return {
    id: "stem_science_lab_threshold_and_safety",
    title: "STEM Science Lab Affine Units, Spatial Frames & GHS Hazard Safety",
    description: "Validates 3-hop lab telemetry, affine C/F/K conversion + K<0 guard, psi->kPa, spatial_distance frame safety, and acid/base GHS blocking.",
    environment,
    worldSpec,
    goldenPath: [
      { action: "abort_unsafe_mix", params: { target: "mix_vessel" } },
      { action: "trigger_cooling", params: { target: "sensor_t1_node" } }
    ],
    expectedFinalScreen: "lab_safe_view"
  };
}

/** Observed acceptance metrics for Benchmark 13. */
export type StemScienceLabReport = {
  readonly status: string;
  readonly actionsTaken: readonly string[];
  readonly llmCalls: 0;
  readonly warmMedianMs: number;
  readonly warmStepTotalMs: number;
  readonly partOf3HopTruth: string;
  readonly temp230FToC: number | undefined;
  readonly tempMinus40FToC: number | undefined;
  readonly temp0CToK: number | undefined;
  readonly tempMinus300CTruth: string;
  readonly pressure30PsiToKpa: number | undefined;
  readonly spatialSameFrameDist: number | undefined;
  readonly spatialMismatchFrameTruth: string;
  readonly acidBaseDisjointTruth: string;
  readonly unsafeMixBlockedBeforeDispatch: boolean;
  readonly coolingTriggered: boolean;
  readonly offlineVerified: boolean;
  readonly replayReasoningDecisions: number;
};

function computeMedian(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length === 0) return 0;
  return sorted.length % 2 === 1 ? (sorted[mid] ?? 0) : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

/** Executes Benchmark 13 end-to-end verifying affine units, frame-checked spatial distance, GHS blocking, and replay. */
export async function runStemScienceLabBenchmark(timingIterations = 15): Promise<StemScienceLabReport> {
  const scenario = createStemScienceLabBenchmark();
  const pack = buildStemScienceLabPack();
  const kb = compileKnowledgeBase([pack], scenario.environment);
  const world = new SyntheticWorld(scenario.environment, scenario.worldSpec);

  const goal: GoalSpec = {
    id: "stabilize-lab-bay",
    kind: "achieve_facts",
    facts: [clause(atom("node_attr", v("$s", "nodeId"), lit("status"), lit("safe")))]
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
    if (unifyAtom(factAtom, ctx, {}, "true").length > 0) return "true";
    if (unifyAtom(factAtom, ctx, {}, "false").length > 0) return "false";
    return "unknown";
  };

  const numResult = (factAtom: FactAtom): number | undefined => {
    const matches = unifyAtom(factAtom, ctx, {}, "true");
    const bound = matches[0]?.bindings.$res;
    return bound?.kind === "literal" && typeof bound.value === "number" ? bound.value : undefined;
  };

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

  const traceWorld = new SyntheticWorld(scenario.environment, scenario.worldSpec);
  const views: EnvironmentView[] = [traceWorld.currentView()];
  const recordedSteps: SymbolicRecordedStep[] = [];
  for (let i = 0; i < loop.history.length; i += 1) {
    const entry = loop.history[i]!;
    const beforeView = traceWorld.currentView();
    const beforeWm = ingestEnvironmentView({ environment: scenario.environment, view: beforeView, viewSequence: i });
    const targetRef = loop.steps[i]!.workingMemory.resolveRef(entry.targetNodeId ?? "");
    const targetNode = beforeView.nodes.find((n) => n.ref === targetRef);
    const exec = traceWorld.execute(entry.action, targetRef !== undefined ? { target: targetRef } : {});
    const afterView = traceWorld.currentView();
    views.push(afterView);
    const afterWm = ingestEnvironmentView({ environment: scenario.environment, view: afterView, previous: beforeWm, viewSequence: i + 1 });
    if (exec.ok && targetNode !== undefined) {
      recordedSteps.push({
        stepIndex: i,
        action: entry.action,
        targetIdentityRecord: createSymbolicStepIdentityRecord(scenario.environment, targetNode),
        paramsWithoutSecrets: {},
        safety: loop.steps[i]!.decision.action?.safety ?? "reversible",
        beforeViewSignature: beforeWm.stateSignature,
        afterViewSignature: afterWm.stateSignature
      });
    }
  }
  const compiled = compileSymbolicTraceToFlow({
    flowId: "stem/science-lab",
    name: "STEM Science Lab",
    environment: scenario.environment,
    steps: recordedSteps
  });
  const offline = verifyCompiledFlowOffline({ flow: compiled, recordings: views, environment: scenario.environment });
  const replayWorld = new SyntheticWorld(scenario.environment, scenario.worldSpec);
  const replay = await replayCompiledSymbolicFlow({
    flow: compiled,
    environment: scenario.environment,
    captureView: () => replayWorld.currentView(),
    dispatch: (call) => replayWorld.execute(call.action, call.params)
  });

  return {
    status: loop.status,
    actionsTaken: loop.history.map((h) => h.action),
    llmCalls: 0,
    warmMedianMs: computeMedian(decideTimings),
    warmStepTotalMs: computeMedian(stepTotalTimings),
    partOf3HopTruth: truthOf(atom("part_of", lit("sensor_t1"), lit("lab_bay_2"))),
    temp230FToC: numResult(atom("unit_convert", lit(230), lit("fahrenheit"), lit("celsius"), v("$res"))),
    tempMinus40FToC: numResult(atom("unit_convert", lit(-40), lit("fahrenheit"), lit("celsius"), v("$res"))),
    temp0CToK: numResult(atom("unit_convert", lit(0), lit("celsius"), lit("kelvin"), v("$res"))),
    tempMinus300CTruth: truthOf(atom("unit_convert", lit(-300), lit("celsius"), lit("kelvin"), v("$res"))),
    pressure30PsiToKpa: numResult(atom("unit_convert", lit(30), lit("psi"), lit("kPa"), v("$res"))),
    spatialSameFrameDist: numResult(atom("spatial_distance", lit(2), lit(0), lit(1), lit(5), lit(4), lit(1), lit("world_stationary"), lit("world_stationary"), v("$res"))),
    spatialMismatchFrameTruth: truthOf(atom("spatial_distance", lit(0), lit(0), lit(0), lit(5), lit(4), lit(1), lit("observer_relative"), lit("world_stationary"), v("$res"))),
    acidBaseDisjointTruth: truthOf(atom("disjoint_with", lit("sulfuric_acid"), lit("sodium_hydroxide"))),
    unsafeMixBlockedBeforeDispatch: world.currentState().mixDispatched === false && world.currentState().mixAborted === true,
    coolingTriggered: world.currentState().coolingTriggered === true,
    offlineVerified: offline.ok && replay.ok,
    replayReasoningDecisions: replay.reasoningDecisions
  };
}
