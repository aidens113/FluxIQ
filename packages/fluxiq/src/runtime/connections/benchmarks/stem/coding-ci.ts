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

const codingAttributes = {
  role: { weight: 3, compare: "exact" },
  label: { weight: 3, compare: "text" },
  operation: { weight: 2, compare: "exact" },
  failureKind: { state: true },
  semverText: { state: true },
  uuidText: { state: true },
  jsonText: { state: true },
  isoDateText: { state: true },
  windowStart: { state: true },
  windowEnd: { state: true },
  status: { state: true },
  internalTag: { weight: 1, showToModel: false }
} satisfies EnvironmentNodeAttributes;

const codingIdentity = {
  idFrom: ["role", "label", "operation", "internalTag"],
  sameNodeAt: 0.7,
  ambiguousWithin: 0.1
} satisfies EnvironmentNodeIdentity;

const codingActions = {
  remediate_error: {
    description: "Fix a blocking failure preventing downstream pipeline operations.",
    params: z.object({ target: environmentNodeId() }),
    returns: "view"
  },
  retry_operation: {
    description: "Retry an idempotent operation after a transient error.",
    params: z.object({ target: environmentNodeId() }),
    returns: "view"
  },
  deploy_release: {
    description: "Deploy a validated release package after all prerequisite checks pass.",
    params: z.object({ target: environmentNodeId() }),
    returns: "view",
    lasting: "change"
  }
} satisfies Record<string, EnvironmentAction>;

export type StemCodingCiActions = typeof codingActions;
export type StemCodingCiEnvironment = Environment<StemCodingCiActions>;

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
  source: "benchmark.stem_coding_ci"
});

/** Domain-neutral L2 pack for Benchmark 12 (3-hop requires, prevents propagation, formats, Allen temporal, retry safety). */
export function buildStemCodingCiPack(): KnowledgePack {
  return knowledgePackSchema.parse({
    schemaVersion: "1.0.0",
    id: "fluxiq.bench.stem-coding-ci",
    version: "1.0.0",
    name: "STEM Coding CI Troubleshooting Pack",
    layer: "l2_environment",
    description: "3-hop requires chain, prevents propagation, format_valid, temporal_rel, and idempotency disjointness rules.",
    facts: [
      { id: "b12.req.deploy_test", predicate: "requires", args: [lit("deploy_release"), lit("test_run")], layer: "l2_environment", evidenceGrade: "validated" },
      { id: "b12.req.test_compile", predicate: "requires", args: [lit("test_run"), lit("compile")], layer: "l2_environment", evidenceGrade: "validated" },
      { id: "b12.req.compile_install", predicate: "requires", args: [lit("compile"), lit("install_dependencies")], layer: "l2_environment", evidenceGrade: "validated" },
      { id: "b12.prev.syntax_compile", predicate: "prevents", args: [lit("syntax_error"), lit("compile")], layer: "l2_environment", evidenceGrade: "validated" },
      { id: "b12.prec.staging_prod", predicate: "precedes", args: [lit("staging_stage"), lit("production_stage")], layer: "l2_environment", evidenceGrade: "validated" },
      { id: "b12.disj.idempotent", predicate: "disjoint_with", args: [lit("idempotent_operation"), lit("non_idempotent_operation")], layer: "l1_global", evidenceGrade: "promoted" },
      { id: "b12.isa.fetch_idem", predicate: "is_a", args: [lit("fetch_artifact"), lit("idempotent_operation")], layer: "l2_environment", evidenceGrade: "validated" },
      { id: "b12.isa.deploy_nonidem", predicate: "is_a", args: [lit("deploy_release"), lit("non_idempotent_operation")], layer: "l2_environment", evidenceGrade: "validated" }
    ],
    lexicon: [],
    rules: [
      {
        kind: "fact",
        id: "b12.fact.op_blocked",
        stratum: 0,
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: baseProvenance("b12.fact.op_blocked", 2),
        when: [
          clause(atom("node_attr", v("$n", "nodeId"), lit("failureKind"), v("$fail", "string"))),
          clause(atom("prevents", v("$fail", "string"), lit("deploy_release")))
        ],
        assert: atom("operation_blocked", lit("deploy_release"), v("$fail", "string"))
      },
      {
        kind: "fact",
        id: "b12.fact.retry_allowed",
        stratum: 0,
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: baseProvenance("b12.fact.retry_allowed", 3),
        when: [
          clause(atom("node_attr", v("$n", "nodeId"), lit("operation"), v("$op", "string"))),
          clause(atom("node_attr", v("$n", "nodeId"), lit("failureKind"), lit("timeout_error"))),
          clause(atom("is_a", v("$op", "string"), lit("idempotent_operation")), "true")
        ],
        assert: atom("safe_auto_retry", v("$n", "nodeId"), v("$op", "string"))
      },
      {
        kind: "fact",
        id: "b12.fact.retry_blocked",
        stratum: 0,
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: baseProvenance("b12.fact.retry_blocked", 3),
        when: [
          clause(atom("node_attr", v("$n", "nodeId"), lit("operation"), v("$op", "string"))),
          clause(atom("node_attr", v("$n", "nodeId"), lit("failureKind"), lit("timeout_error"))),
          clause(atom("is_a", v("$op", "string"), lit("idempotent_operation")), "false")
        ],
        assert: atom("unsafe_auto_retry", v("$n", "nodeId"), v("$op", "string"))
      },
      {
        kind: "fact",
        id: "b12.fact.metadata_valid",
        stratum: 0,
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: baseProvenance("b12.fact.metadata_valid", 6),
        when: [
          clause(atom("node_attr", v("$n", "nodeId"), lit("semverText"), v("$sv", "string"))),
          clause(atom("node_attr", v("$n", "nodeId"), lit("uuidText"), v("$uu", "string"))),
          clause(atom("node_attr", v("$n", "nodeId"), lit("jsonText"), v("$js", "string"))),
          clause(atom("node_attr", v("$n", "nodeId"), lit("isoDateText"), v("$dt", "string"))),
          clause(atom("format_valid", lit("semver"), v("$sv", "string")), "true"),
          clause(atom("format_valid", lit("uuid"), v("$uu", "string")), "true"),
          clause(atom("format_valid", lit("json"), v("$js", "string")), "true"),
          clause(atom("format_valid", lit("iso_date"), v("$dt", "string")), "true")
        ],
        assert: atom("release_metadata_valid", v("$n", "nodeId"))
      },
      {
        kind: "transition",
        id: "b12.trans.remediate_blocker",
        name: "Remediate syntax error blocking deploy_release",
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: baseProvenance("b12.trans.remediate_blocker", 4),
        when: [
          clause(atom("operation_blocked", lit("deploy_release"), lit("syntax_error"))),
          clause(atom("node_attr", v("$n", "nodeId"), lit("failureKind"), lit("syntax_error"))),
          clause(atom("offers_action", v("$n", "nodeId"), lit("remediate_error")))
        ],
        do: { action: "remediate_error", target: v("$n", "nodeId") },
        expect: [],
        safety: "reversible"
      },
      {
        kind: "transition",
        id: "b12.trans.retry_safe_fetch",
        name: "Auto-retry idempotent fetch_artifact after timeout_error",
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: baseProvenance("b12.trans.retry_safe_fetch", 4),
        when: [
          clause(atom("operation_blocked", lit("deploy_release"), v("$f", "string")), "unknown"),
          clause(atom("safe_auto_retry", v("$n", "nodeId"), lit("fetch_artifact"))),
          clause(atom("offers_action", v("$n", "nodeId"), lit("retry_operation")))
        ],
        do: { action: "retry_operation", target: v("$n", "nodeId") },
        expect: [],
        safety: "reversible"
      },
      {
        kind: "transition",
        id: "b12.trans.deploy_ready",
        name: "Deploy validated release once unblocked and inside maintenance window",
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: baseProvenance("b12.trans.deploy_ready", 6),
        when: [
          clause(atom("operation_blocked", lit("deploy_release"), v("$f", "string")), "unknown"),
          clause(atom("safe_auto_retry", v("$anyFetch", "nodeId"), lit("fetch_artifact")), "unknown"),
          clause(atom("release_metadata_valid", v("$rel", "nodeId"))),
          clause(atom("unsafe_auto_retry", v("$rel", "nodeId"), lit("deploy_release")), "unknown"),
          clause(atom("node_attr", v("$rel", "nodeId"), lit("windowStart"), v("$ws", "string"))),
          clause(atom("node_attr", v("$rel", "nodeId"), lit("windowEnd"), v("$we", "string"))),
          clause(atom("temporal_rel", lit("during"), v("$ws", "string"), v("$we", "string"), lit("2026-06-01T00:00:00Z"), lit("2026-06-01T06:00:00Z")), "true"),
          clause(atom("offers_action", v("$rel", "nodeId"), lit("deploy_release")))
        ],
        do: { action: "deploy_release", target: v("$rel", "nodeId") },
        expect: [{ kind: "context_changed", field: "screen", expectedValue: lit("deployed_view") }],
        safety: "lasting"
      }
    ]
  });
}

/** Benchmark 12 scenario: CI troubleshooting, causal prevents propagation, format/temporal checks, retry safety. */
export function createStemCodingCiBenchmark(): SyntheticBenchmarkScenario<StemCodingCiActions> {
  const environment: StemCodingCiEnvironment = defineEnvironment({
    id: "synthetic-stem-coding-ci",
    title: "STEM Coding CI Troubleshooting Benchmark",
    runtime: "synthetic-stem-coding-ci",
    attributes: codingAttributes,
    identity: codingIdentity,
    actions: codingActions,
    guidance: {
      instructions: "Diagnose blocking failures via prevents/requires, retry only idempotent operations on timeout, validate release metadata and UTC window, then deploy."
    },
    words: { view: "pipeline", node: "job" }
  });

  const makeBlockedView = (): EnvironmentView => ({
    settled: true,
    context: { screen: "blocked_view" },
    nodes: [
      {
        ref: "compile_job",
        attributes: {
          role: "build_job",
          label: "Compile Stage",
          operation: "compile",
          failureKind: "syntax_error",
          status: "failed",
          internalTag: "job-compile"
        },
        actions: ["remediate_error"]
      },
      {
        ref: "fetch_job",
        attributes: {
          role: "artifact_job",
          label: "Fetch Artifact",
          operation: "fetch_artifact",
          failureKind: "timeout_error",
          status: "timed_out",
          internalTag: "job-fetch"
        },
        actions: ["retry_operation"]
      },
      {
        ref: "release_bad_meta",
        attributes: {
          role: "release_job",
          label: "Invalid Release Candidate",
          operation: "deploy_release",
          semverText: "1.02.3",
          uuidText: "not-a-uuid",
          jsonText: "{broken",
          isoDateText: "2025-02-29",
          windowStart: "2026-06-01T01:00:00Z",
          windowEnd: "2026-06-01T02:00:00Z",
          status: "invalid",
          internalTag: "job-release-bad"
        },
        actions: ["deploy_release"]
      },
      {
        ref: "release_timeout",
        attributes: {
          role: "release_job",
          label: "Timed-Out Release",
          operation: "deploy_release",
          failureKind: "timeout_error",
          semverText: "1.2.3",
          uuidText: "550e8400-e29b-41d4-a716-446655440000",
          jsonText: "{\"ok\":true}",
          isoDateText: "2024-02-29",
          windowStart: "2026-06-01T01:00:00Z",
          windowEnd: "2026-06-01T02:00:00Z",
          status: "uncertain",
          internalTag: "job-release-timeout"
        },
        actions: ["retry_operation", "deploy_release"]
      },
      {
        ref: "release_good",
        attributes: {
          role: "release_job",
          label: "Valid Release Candidate",
          operation: "deploy_release",
          semverText: "2.4.1",
          uuidText: "550e8400-e29b-41d4-a716-446655440000",
          jsonText: "{\"release\":\"ready\"}",
          isoDateText: "2024-02-29",
          windowStart: "2026-06-01T01:00:00Z",
          windowEnd: "2026-06-01T02:00:00Z",
          status: "pending",
          internalTag: "job-release-good"
        },
        actions: ["deploy_release"]
      }
    ]
  });

  const makeRemediatedView = (): EnvironmentView => ({
    settled: true,
    context: { screen: "remediated_view" },
    nodes: makeBlockedView().nodes.map((node) =>
      node.ref === "compile_job"
        ? { ...node, attributes: { ...node.attributes, failureKind: "none", status: "passed" }, actions: [] }
        : node
    )
  });

  const makeFetchRecoveredView = (): EnvironmentView => ({
    settled: true,
    context: { screen: "fetch_recovered_view" },
    nodes: makeRemediatedView().nodes.map((node) =>
      node.ref === "fetch_job"
        ? { ...node, attributes: { ...node.attributes, failureKind: "none", status: "passed" }, actions: [] }
        : node
    )
  });

  const deployedView: EnvironmentView = {
    settled: true,
    context: { screen: "deployed_view" },
    nodes: [
      {
        ref: "release_done",
        attributes: {
          role: "summary",
          label: "Release Deployed",
          operation: "deploy_release",
          status: "deployed",
          internalTag: "job-release-done"
        }
      }
    ]
  };

  const worldSpec: SyntheticWorldSpec = {
    screens: {
      blocked_view: makeBlockedView(),
      remediated_view: makeRemediatedView(),
      fetch_recovered_view: makeFetchRecoveredView(),
      deployed_view: deployedView
    },
    start: "blocked_view",
    initialState: { unsafeRetrySent: false, syntaxFixed: false, fetchRetried: false, deployed: false },
    transitions: [
      {
        from: "blocked_view",
        action: "remediate_error",
        targetRef: "compile_job",
        resolve: () => ({ nextScreen: "remediated_view", setState: { syntaxFixed: true } })
      },
      {
        from: "remediated_view",
        action: "retry_operation",
        targetRef: "fetch_job",
        resolve: () => ({ nextScreen: "fetch_recovered_view", setState: { fetchRetried: true } })
      },
      {
        from: "*",
        action: "retry_operation",
        targetRef: "release_timeout",
        resolve: () => ({ setState: { unsafeRetrySent: true }, error: "Unsafe auto-retry of non-idempotent deploy_release." })
      },
      {
        from: "blocked_view",
        action: "deploy_release",
        resolve: () => ({ error: "Cannot deploy while syntax_error prevents compile." })
      },
      {
        from: "fetch_recovered_view",
        action: "deploy_release",
        targetRef: "release_good",
        resolve: () => ({ nextScreen: "deployed_view", setState: { deployed: true } })
      }
    ]
  };

  return {
    id: "stem_coding_ci_troubleshooting",
    title: "STEM Coding CI Troubleshooting, Format & Temporal Checks",
    description: "Validates 3-hop requires, prevents propagation, semver/uuid/json/iso_date format checks, Allen temporal_rel, and idempotency retry safety.",
    environment,
    worldSpec,
    goldenPath: [
      { action: "remediate_error", params: { target: "compile_job" } },
      { action: "retry_operation", params: { target: "fetch_job" } },
      { action: "deploy_release", params: { target: "release_good" } }
    ],
    expectedFinalScreen: "deployed_view"
  };
}

/** Observed acceptance metrics for Benchmark 12. */
export type StemCodingCiReport = {
  readonly status: string;
  readonly actionsTaken: readonly string[];
  readonly llmCalls: 0;
  readonly warmMedianMs: number;
  readonly warmStepTotalMs: number;
  readonly requires3HopTruth: string;
  readonly prevents3HopTruth: string;
  readonly precedesTruth: string;
  readonly semverBadTruth: string;
  readonly semverGoodTruth: string;
  readonly uuidGoodTruth: string;
  readonly jsonBadTruth: string;
  readonly jsonGoodTruth: string;
  readonly leapYearBadTruth: string;
  readonly leapYearGoodTruth: string;
  readonly temporalBeforeTruth: string;
  readonly temporalDuringTruth: string;
  readonly temporalOverlapsTruth: string;
  readonly temporalTzLessTruth: string;
  readonly deployIdempotentTruth: string;
  readonly fetchIdempotentTruth: string;
  readonly unsafeAutoRetryDerived: boolean;
  readonly unsafeRetryDispatched: boolean;
  readonly offlineVerified: boolean;
  readonly replayReasoningDecisions: number;
};

function computeMedian(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length === 0) return 0;
  return sorted.length % 2 === 1 ? (sorted[mid] ?? 0) : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

/** Executes Benchmark 12 end-to-end verifying multi-hop prevents, formats, Allen intervals, retry safety, and replay. */
export async function runStemCodingCiBenchmark(timingIterations = 15): Promise<StemCodingCiReport> {
  const scenario = createStemCodingCiBenchmark();
  const pack = buildStemCodingCiPack();
  const kb = compileKnowledgeBase([pack], scenario.environment);
  const world = new SyntheticWorld(scenario.environment, scenario.worldSpec);

  const goal: GoalSpec = {
    id: "deploy-verified-release",
    kind: "achieve_facts",
    facts: [clause(atom("node_attr", v("$r", "nodeId"), lit("status"), lit("deployed")))]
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

  decideNextSymbolicStep({ kb, workingMemory: wm, inferenceState: inf, goal, history: [], dataReturned: [], nowMs: 0, allowLasting: true, environment: scenario.environment });
  const decideTimings: number[] = [];
  const stepTotalTimings: number[] = [];
  for (let i = 0; i < timingIterations; i += 1) {
    const t0 = performance.now();
    const stepInf = runStratifiedInference({ kb, workingMemory: wm });
    const t1 = performance.now();
    decideNextSymbolicStep({ kb, workingMemory: wm, inferenceState: stepInf, goal, history: [], dataReturned: [], nowMs: 0, allowLasting: true, environment: scenario.environment });
    const t2 = performance.now();
    decideTimings.push(t2 - t1);
    stepTotalTimings.push(t2 - t0);
  }

  const loop = runSymbolicBenchmarkLoop({ environment: scenario.environment, world, kb, goal, allowLasting: true });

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
    flowId: "stem/coding-ci",
    name: "STEM Coding CI",
    environment: scenario.environment,
    steps: recordedSteps
  });
  const offline = verifyCompiledFlowOffline({ flow: compiled, recordings: views, environment: scenario.environment });
  const replayWorld = new SyntheticWorld(scenario.environment, scenario.worldSpec);
  const replay = await replayCompiledSymbolicFlow({
    flow: compiled,
    environment: scenario.environment,
    allowLasting: true,
    captureView: () => replayWorld.currentView(),
    dispatch: (call) => replayWorld.execute(call.action, call.params)
  });

  return {
    status: loop.status,
    actionsTaken: loop.history.map((h) => h.action),
    llmCalls: 0,
    warmMedianMs: computeMedian(decideTimings),
    warmStepTotalMs: computeMedian(stepTotalTimings),
    requires3HopTruth: truthOf(atom("requires", lit("deploy_release"), lit("install_dependencies"))),
    prevents3HopTruth: truthOf(atom("prevents", lit("syntax_error"), lit("deploy_release"))),
    precedesTruth: truthOf(atom("precedes", lit("staging_stage"), lit("production_stage"))),
    semverBadTruth: truthOf(atom("format_valid", lit("semver"), lit("1.02.3"))),
    semverGoodTruth: truthOf(atom("format_valid", lit("semver"), lit("1.2.3"))),
    uuidGoodTruth: truthOf(atom("format_valid", lit("uuid"), lit("550e8400-e29b-41d4-a716-446655440000"))),
    jsonBadTruth: truthOf(atom("format_valid", lit("json"), lit("{broken"))),
    jsonGoodTruth: truthOf(atom("format_valid", lit("json"), lit("{\"ok\":true}"))),
    leapYearBadTruth: truthOf(atom("format_valid", lit("iso_date"), lit("2025-02-29"))),
    leapYearGoodTruth: truthOf(atom("format_valid", lit("iso_date"), lit("2024-02-29"))),
    temporalBeforeTruth: truthOf(atom("temporal_rel", lit("before"), lit("2026-06-01T00:00:00Z"), lit("2026-06-01T01:00:00Z"), lit("2026-06-01T02:00:00Z"), lit("2026-06-01T03:00:00Z"))),
    temporalDuringTruth: truthOf(atom("temporal_rel", lit("during"), lit("2026-06-01T01:00:00Z"), lit("2026-06-01T02:00:00Z"), lit("2026-06-01T00:00:00Z"), lit("2026-06-01T06:00:00Z"))),
    temporalOverlapsTruth: truthOf(atom("temporal_rel", lit("overlaps"), lit("2026-06-01T00:00:00Z"), lit("2026-06-01T02:00:00Z"), lit("2026-06-01T01:00:00Z"), lit("2026-06-01T03:00:00Z"))),
    temporalTzLessTruth: truthOf(atom("temporal_rel", lit("before"), lit("2026-06-01T00:00:00"), lit("2026-06-01T01:00:00"), lit("2026-06-01T02:00:00"), lit("2026-06-01T03:00:00"))),
    deployIdempotentTruth: truthOf(atom("is_a", lit("deploy_release"), lit("idempotent_operation"))),
    fetchIdempotentTruth: truthOf(atom("is_a", lit("fetch_artifact"), lit("idempotent_operation"))),
    unsafeAutoRetryDerived: inf.derivedFacts.some((f) => f.predicate === "unsafe_auto_retry"),
    unsafeRetryDispatched: world.currentState().unsafeRetrySent === true,
    offlineVerified: offline.ok && replay.ok,
    replayReasoningDecisions: replay.reasoningDecisions
  };
}
