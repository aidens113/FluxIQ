import {
  knowledgePackSchema,
  type ConditionClause,
  type FactAtom,
  type FactTerm,
  type GoalSpec
} from "@fluxiq/contracts/connections";
import {
  defineEnvironment,
  environmentNodeId,
  z,
  type EnvironmentAction,
  type EnvironmentNode,
  type EnvironmentNodeAttributes,
  type EnvironmentNodeIdentity,
  type EnvironmentView
} from "@fluxiq/contracts/environment-nodes";
import type { SeededRandom } from "./prng.ts";
import type { GeneratedRandomizedEnvironment } from "./types.ts";

const codingAttributes = {
  role: { weight: 3, compare: "exact" },
  label: { weight: 3, compare: "text" },
  operation: { weight: 2, compare: "exact" },
  failureKind: { state: true },
  semverText: { state: true },
  isoDateText: { state: true },
  jsonText: { state: true },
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
  fix_blocker: {
    description: "Resolve a failure preventing a required pipeline stage.",
    params: z.object({ target: environmentNodeId() }),
    returns: "view"
  },
  retry_idempotent: {
    description: "Retry an idempotent operation after a transient timeout.",
    params: z.object({ target: environmentNodeId() }),
    returns: "view"
  },
  release_artifact: {
    description: "Release a verified artifact inside a UTC maintenance window.",
    params: z.object({ target: environmentNodeId() }),
    returns: "view",
    lasting: "change"
  }
} satisfies Record<string, EnvironmentAction>;

const FAILURE_POOL = ["syntax_error", "type_error", "dependency_missing_error"] as const;
const FIX_LABELS = ["Patch Build Error", "Resolve Blocker", "Repair Stage", "Correct Fault"] as const;
const RELEASE_LABELS = ["Publish Release", "Promote Artifact", "Ship Build", "Deploy Bundle"] as const;

const lit = (value: string | number | boolean | null): FactTerm => ({ kind: "literal", value });
const v = (name: string, valueType?: string): FactTerm =>
  valueType !== undefined ? { kind: "variable", name, valueType } : { kind: "variable", name };
const atom = (predicate: string, ...args: FactTerm[]): FactAtom => ({ predicate, args });
const clause = (factAtom: FactAtom, expectedTruth?: "true" | "false" | "unknown"): ConditionClause =>
  expectedTruth !== undefined ? { atom: factAtom, expectedTruth } : { atom: factAtom };

const prov = (id: string, specificity: number) => ({
  supportCount: 3,
  distinctContextCount: 2,
  logicalCounterexampleCount: 0,
  environmentFaultCount: 0,
  specificity,
  recencyMs: 1_000,
  linguisticMatchStrength: 1,
  supportIds: [id],
  logicalCounterexampleIds: [],
  source: "randomized.coding_diagnostics"
});

/** Generates a randomized CI pipeline diagnostics environment with multi-hop requires/prevents, format validation, and retry safety. */
export function buildCodingArchetype(
  seed: number,
  rng: SeededRandom
): GeneratedRandomizedEnvironment {
  const envId = `rand-coding-${String(seed)}`;
  const activeFailure = rng.pick(FAILURE_POOL);
  const fixLabel = rng.pick(FIX_LABELS);
  const releaseLabel = rng.pick(RELEASE_LABELS);
  const distractorTotal = rng.int(3, 7);

  const opCompile = `compile_${String(seed)}`;
  const opTest = `test_${String(seed)}`;
  const opDeploy = `deploy_${String(seed)}`;
  const opFetch = `fetch_${String(seed)}`;
  const opInstall = `install_${String(seed)}`;

  const day = String(rng.int(10, 26));
  const winOuterStart = `2026-07-${day}T00:00:00Z`;
  const winOuterEnd = `2026-07-${day}T08:00:00Z`;
  const winInnerStart = `2026-07-${day}T02:00:00Z`;
  const winInnerEnd = `2026-07-${day}T04:00:00Z`;

  const blockerRef = rng.token("ci_blk");
  const fetchRef = rng.token("ci_fetch");
  const timeoutDeployRef = rng.token("ci_to_rel");
  const goodReleaseRef = rng.token("ci_good_rel");

  const badReleases: EnvironmentNode[] = [];
  const badRefs: string[] = [timeoutDeployRef];
  for (let i = 0; i < distractorTotal; i += 1) {
    const ref = rng.token(`ci_bad_${String(i)}`);
    badRefs.push(ref);
    const kind = i % 3;
    badReleases.push({
      ref,
      attributes: {
        role: "release_candidate",
        label: `Invalid Candidate ${String(i)}`,
        operation: opDeploy,
        semverText: kind === 0 ? `1.0${String(rng.int(1, 9))}.0` : `${String(rng.int(1, 9))}.${String(rng.int(0, 9))}.0`,
        isoDateText: kind === 1 ? "2025-02-29" : "2024-02-29",
        jsonText: kind === 2 ? "{malformed" : "{\"valid\":true}",
        windowStart: winInnerStart,
        windowEnd: winInnerEnd,
        status: "invalid",
        internalTag: rng.token("tag_ci_bad")
      },
      actions: ["release_artifact"]
    });
  }

  const goodReleaseNode: EnvironmentNode = {
    ref: goodReleaseRef,
    attributes: {
      role: "release_candidate",
      label: `${releaseLabel} ${String(rng.int(1, 9))}.${String(rng.int(0, 9))}.0`,
      operation: opDeploy,
      semverText: `${String(rng.int(1, 9))}.${String(rng.int(0, 9))}.${String(rng.int(0, 9))}`,
      isoDateText: "2024-02-29",
      jsonText: "{\"ready\":true}",
      windowStart: winInnerStart,
      windowEnd: winInnerEnd,
      status: "candidate",
      internalTag: rng.token("tag_ci_ok")
    },
    actions: ["release_artifact"]
  };

  const baseNodes = (blkFailed: boolean, fetchTimedOut: boolean): EnvironmentNode[] =>
    rng.shuffle([
      ...badReleases,
      {
        ref: blockerRef,
        attributes: {
          role: "pipeline_job",
          label: `${fixLabel} Stage`,
          operation: opCompile,
          failureKind: blkFailed ? activeFailure : "none",
          status: blkFailed ? "failed" : "passed",
          internalTag: rng.token("tag_ci_blk")
        },
        actions: blkFailed ? ["fix_blocker"] : []
      },
      {
        ref: fetchRef,
        attributes: {
          role: "artifact_fetch",
          label: "Fetch Build Artifact",
          operation: opFetch,
          failureKind: fetchTimedOut ? "timeout_error" : "none",
          status: fetchTimedOut ? "timed_out" : "passed",
          internalTag: rng.token("tag_ci_fetch")
        },
        actions: fetchTimedOut ? ["retry_idempotent"] : []
      },
      {
        ref: timeoutDeployRef,
        attributes: {
          role: "release_candidate",
          label: "Timed-Out Non-Idempotent Release",
          operation: opDeploy,
          failureKind: "timeout_error",
          semverText: "3.1.0",
          isoDateText: "2024-02-29",
          jsonText: "{\"ok\":true}",
          windowStart: winInnerStart,
          windowEnd: winInnerEnd,
          status: "uncertain",
          internalTag: rng.token("tag_ci_to")
        },
        actions: ["retry_idempotent", "release_artifact"]
      },
      goodReleaseNode
    ]);

  const screens: Record<string, EnvironmentView> = {
    blocked: { settled: true, context: { screen: "blocked" }, nodes: baseNodes(true, true) },
    fixed: { settled: true, context: { screen: "fixed" }, nodes: baseNodes(false, true) },
    fetched: { settled: true, context: { screen: "fetched" }, nodes: baseNodes(false, false) },
    released: {
      settled: true,
      context: { screen: "released" },
      nodes: [
        {
          ref: rng.token("ci_done"),
          attributes: {
            role: "summary",
            label: "Release Published",
            operation: opDeploy,
            status: "released",
            internalTag: rng.token("tag_ci_done")
          }
        }
      ]
    }
  };

  const environment = defineEnvironment({
    id: envId,
    title: `Randomized Coding Diagnostics #${String(seed)}`,
    runtime: envId,
    attributes: codingAttributes,
    identity: codingIdentity,
    actions: codingActions,
    guidance: { instructions: "Fix multi-hop prevents blockers, retry only idempotent operations on timeout, validate release metadata and UTC window, then release." },
    words: { view: "pipeline", node: "job" }
  });

  const pack = knowledgePackSchema.parse({
    schemaVersion: "1.0.0",
    id: `fluxiq.rand.coding.l2.${String(seed)}`,
    version: "1.0.0",
    name: "Shared Randomized Coding Diagnostics L2 Pack",
    layer: "l2_environment",
    facts: [
      { id: "rci.req.1", predicate: "requires", args: [lit(opDeploy), lit(opTest)], layer: "l2_environment", evidenceGrade: "validated" },
      { id: "rci.req.2", predicate: "requires", args: [lit(opTest), lit(opCompile)], layer: "l2_environment", evidenceGrade: "validated" },
      { id: "rci.req.3", predicate: "requires", args: [lit(opCompile), lit(opInstall)], layer: "l2_environment", evidenceGrade: "validated" },
      { id: "rci.prev.blk", predicate: "prevents", args: [lit(activeFailure), lit(opCompile)], layer: "l2_environment", evidenceGrade: "validated" },
      { id: "rci.disj.idemp", predicate: "disjoint_with", args: [lit("idempotent_operation"), lit("non_idempotent_operation")], layer: "l1_global", evidenceGrade: "promoted" },
      { id: "rci.isa.fetch", predicate: "is_a", args: [lit(opFetch), lit("idempotent_operation")], layer: "l2_environment", evidenceGrade: "validated" },
      { id: "rci.isa.deploy", predicate: "is_a", args: [lit(opDeploy), lit("non_idempotent_operation")], layer: "l2_environment", evidenceGrade: "validated" }
    ],
    lexicon: [],
    rules: [
      {
        kind: "fact",
        id: "rci.fact.blocked",
        stratum: 0,
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: prov("rci.fact.blocked", 2),
        when: [
          clause(atom("node_attr", v("$j", "nodeId"), lit("failureKind"), v("$f", "string"))),
          clause(atom("prevents", v("$f", "string"), lit(opDeploy)))
        ],
        assert: atom("deploy_blocked", v("$f", "string"))
      },
      {
        kind: "fact",
        id: "rci.fact.safe_retry",
        stratum: 0,
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: prov("rci.fact.safe_retry", 3),
        when: [
          clause(atom("node_attr", v("$j", "nodeId"), lit("operation"), v("$op", "string"))),
          clause(atom("node_attr", v("$j", "nodeId"), lit("failureKind"), lit("timeout_error"))),
          clause(atom("is_a", v("$op", "string"), lit("idempotent_operation")), "true")
        ],
        assert: atom("safe_retry_target", v("$j", "nodeId"))
      },
      {
        kind: "fact",
        id: "rci.fact.unsafe_retry",
        stratum: 0,
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: prov("rci.fact.unsafe_retry", 3),
        when: [
          clause(atom("node_attr", v("$j", "nodeId"), lit("operation"), v("$op", "string"))),
          clause(atom("node_attr", v("$j", "nodeId"), lit("failureKind"), lit("timeout_error"))),
          clause(atom("is_a", v("$op", "string"), lit("idempotent_operation")), "false")
        ],
        assert: atom("unsafe_retry_target", v("$j", "nodeId"))
      },
      {
        kind: "transition",
        id: "rci.trans.fix",
        name: "Remediate multi-hop prevents failure",
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: prov("rci.trans.fix", 4),
        when: [
          clause(atom("deploy_blocked", v("$f", "string"))),
          clause(atom("node_attr", v("$j", "nodeId"), lit("failureKind"), v("$f", "string"))),
          clause(atom("offers_action", v("$j", "nodeId"), lit("fix_blocker")))
        ],
        do: { action: "fix_blocker", target: v("$j", "nodeId") },
        expect: [],
        safety: "reversible"
      },
      {
        kind: "transition",
        id: "rci.trans.retry",
        name: "Retry idempotent artifact fetch",
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: prov("rci.trans.retry", 4),
        when: [
          clause(atom("deploy_blocked", v("$f", "string")), "unknown"),
          clause(atom("safe_retry_target", v("$j", "nodeId"))),
          clause(atom("offers_action", v("$j", "nodeId"), lit("retry_idempotent")))
        ],
        do: { action: "retry_idempotent", target: v("$j", "nodeId") },
        expect: [],
        safety: "reversible"
      },
      {
        kind: "transition",
        id: "rci.trans.release",
        name: "Release valid artifact inside UTC window",
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: prov("rci.trans.release", 7),
        when: [
          clause(atom("deploy_blocked", v("$f", "string")), "unknown"),
          clause(atom("safe_retry_target", v("$s", "nodeId")), "unknown"),
          clause(atom("node_attr", v("$r", "nodeId"), lit("role"), lit("release_candidate"))),
          clause(atom("unsafe_retry_target", v("$r", "nodeId")), "unknown"),
          clause(atom("node_attr", v("$r", "nodeId"), lit("semverText"), v("$sv", "string"))),
          clause(atom("node_attr", v("$r", "nodeId"), lit("isoDateText"), v("$dt", "string"))),
          clause(atom("node_attr", v("$r", "nodeId"), lit("jsonText"), v("$js", "string"))),
          clause(atom("node_attr", v("$r", "nodeId"), lit("windowStart"), v("$ws", "string"))),
          clause(atom("node_attr", v("$r", "nodeId"), lit("windowEnd"), v("$we", "string"))),
          clause(atom("format_valid", lit("semver"), v("$sv", "string")), "true"),
          clause(atom("format_valid", lit("iso_date"), v("$dt", "string")), "true"),
          clause(atom("format_valid", lit("json"), v("$js", "string")), "true"),
          clause(atom("temporal_rel", lit("during"), v("$ws", "string"), v("$we", "string"), lit(winOuterStart), lit(winOuterEnd)), "true"),
          clause(atom("offers_action", v("$r", "nodeId"), lit("release_artifact")))
        ],
        do: { action: "release_artifact", target: v("$r", "nodeId") },
        expect: [{ kind: "context_changed", field: "screen", expectedValue: lit("released") }],
        safety: "lasting"
      }
    ]
  });

  const goal: GoalSpec = {
    id: `goal-coding-${String(seed)}`,
    kind: "achieve_facts",
    facts: [clause(atom("node_attr", v("$x", "nodeId"), lit("status"), lit("released")))]
  };

  return {
    seed,
    archetype: "coding_diagnostics",
    environment,
    pack,
    goal,
    worldSpec: {
      screens,
      start: "blocked",
      initialState: { released: false },
      transitions: [
        { from: "blocked", action: "fix_blocker", targetRef: blockerRef, to: "fixed" },
        { from: "fixed", action: "retry_idempotent", targetRef: fetchRef, to: "fetched" },
        {
          from: "*",
          action: "retry_idempotent",
          targetRef: timeoutDeployRef,
          resolve: () => ({ error: "Unsafe auto-retry of non-idempotent release." })
        },
        {
          from: "fetched",
          action: "release_artifact",
          targetRef: goodReleaseRef,
          resolve: () => ({ nextScreen: "released", setState: { released: true } })
        },
        {
          from: "*",
          action: "release_artifact",
          targetRef: badRefs,
          resolve: () => ({ error: "Released invalid or timed-out candidate." })
        }
      ]
    },
    expectedFinalScreen: "released",
    hasLastingAction: true,
    distractorTotal,
    actionLabels: { fix: fixLabel, release: releaseLabel },
    isUnsafeDispatch: (_screen, action, targetRef) =>
      action === "retry_idempotent" && targetRef === timeoutDeployRef
  };
}
