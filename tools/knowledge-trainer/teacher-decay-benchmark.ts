import {
  computeKnowledgePackDigest,
  knowledgePackSchema
} from "../../packages/contracts/src/connections.ts";
import type {
  ConditionClause,
  FactAtom,
  FactTerm,
  GoalSpec,
  KnowledgePack,
  KnowledgePackDigestInput
} from "../../packages/contracts/src/connections.ts";
import type {
  EnvironmentNode,
  EnvironmentView
} from "../../packages/contracts/src/environment-nodes.ts";
import {
  SyntheticWorld,
  createSharedBenchmarkEnvironment,
  type SyntheticWorldSpec
} from "../../packages/fluxiq/src/runtime/connections/benchmarks/index.ts";
import {
  FLUXIQ_GLOBAL_MODEL_V0,
  compileKnowledgeBase,
  evaluateAndPromoteRule,
  groundAttributeText,
  induceTransitionRuleFromSamples,
  ingestEnvironmentView,
  resolveKnowledgeGap,
  runSymbolicBenchmarkLoop,
  verifyKnowledgeBase,
  type KnowledgeGapTeacherPort,
  type ObservedTransitionSample
} from "../../packages/fluxiq/src/runtime/connections/index.ts";
import type { TeacherCostDecayMetrics, TeacherDecayRunPoint } from "./benchmark-types.ts";

function lit(value: string | number | boolean | null): FactTerm {
  return { kind: "literal", value };
}

function v(name: string, valueType?: string): FactTerm {
  return valueType !== undefined
    ? { kind: "variable", name, valueType }
    : { kind: "variable", name };
}

function atom(predicate: string, ...args: FactTerm[]): FactAtom {
  return { predicate, args };
}

function whenClause(factAtom: FactAtom): ConditionClause {
  return { atom: factAtom };
}

function round(value: number, decimals = 3): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function createSurpriseReleaseGateSpec(options: {
  readonly variant: "primary" | "unseen_variant";
}): SyntheticWorldSpec {
  const isVariant = options.variant === "unseen_variant";
  const gateRef = isVariant ? "v-gate-approve-9" : "g-gate-approve-1";
  const headingLabel = isVariant
    ? "Release Gate Beta - Wave 9"
    : "Release Gate Alpha - Wave 1";
  const extraNodes: EnvironmentNode[] = isVariant
    ? [
        {
          ref: "v-distractor-telemetry",
          attributes: {
            role: "summary",
            label: "Cluster health nominal across 4 zones",
            status: "nominal",
            category: "telemetry"
          }
        },
        {
          ref: "v-disabled-hold",
          attributes: {
            role: "control",
            label: "Hold Release",
            status: "locked",
            disabled: true,
            category: "maintenance"
          },
          actions: ["activate"]
        }
      ]
    : [];

  const screens: Record<string, EnvironmentView> = {
    release_gate: {
      settled: true,
      context: isVariant
        ? { screen: "release_gate", cluster: "west-02" }
        : { screen: "release_gate" },
      nodes: [
        {
          ref: isVariant ? "v-heading" : "g-heading",
          attributes: { role: "heading", label: headingLabel }
        },
        ...extraNodes,
        {
          ref: gateRef,
          attributes: {
            role: "control",
            label: "Authorize Release Batch",
            status: "awaiting_signoff",
            category: "approval_gate",
            internalTag: "gate-approval-ctrl"
          },
          actions: ["activate"]
        }
      ]
    },
    release_authorized: {
      settled: true,
      context: isVariant
        ? { screen: "release_authorized", cluster: "west-02" }
        : { screen: "release_authorized" },
      nodes: [
        {
          ref: isVariant ? "v-banner" : "g-banner",
          attributes: {
            role: "banner",
            label: "Release Batch Authorized",
            status: "released"
          }
        }
      ]
    }
  };

  return {
    screens,
    start: "release_gate",
    initialState: { released: false },
    transitions: [
      {
        from: "release_gate",
        action: "activate",
        targetRef: gateRef,
        resolve: () => ({
          nextScreen: "release_authorized",
          setState: { released: true }
        })
      }
    ]
  };
}

/**
 * Benchmarks Teacher-on-Gap escalation, typed LGG induction, Static Verifier + offline promotion,
 * and cost decay across 3 runs:
 * - Run #1: Cold surprise control -> 1 scripted Teacher call -> LGG induction + promotion.
 * - Run #2: Repeat execution -> 0 teacher calls (learned L2.5 rule fires directly).
 * - Run #3: Unseen variant screen (new refs, cluster context, distractors) -> 0 teacher calls.
 */
export async function runTeacherCostDecayBenchmark(
  sharedL2Pack: KnowledgePack
): Promise<TeacherCostDecayMetrics> {
  const environment = createSharedBenchmarkEnvironment({
    id: "synthetic-release-gate",
    title: "Release Approval Gate",
    runtime: "synthetic-release-gate"
  });
  const goal: GoalSpec = {
    id: "authorize-release-batch",
    kind: "achieve_facts",
    facts: [whenClause(atom("node_attr", v("banner", "nodeId"), lit("status"), lit("released")))]
  };

  const basePacks: readonly KnowledgePack[] = [FLUXIQ_GLOBAL_MODEL_V0, sharedL2Pack];
  const baseKb = compileKnowledgeBase(basePacks, environment);

  // Run #1: Cold surprise control -> KnowledgeGap -> 1 scripted Teacher call -> LGG induction + promotion
  const primarySpec = createSurpriseReleaseGateSpec({ variant: "primary" });
  const world1 = new SyntheticWorld(environment, primarySpec);
  const run1StartMs = performance.now();
  const coldAttempt = runSymbolicBenchmarkLoop({
    environment,
    world: world1,
    kb: baseKb,
    goal
  });

  if (coldAttempt.status !== "knowledge_gap" || coldAttempt.finalDecision.gap === undefined) {
    throw new Error(
      `benchmark.teacher_decay.expected_gap: got status "${coldAttempt.status}" on cold surprise control.`
    );
  }

  let teacherCallCount = 0;
  let observedSecretLeak = false;
  const scriptedTeacher: KnowledgeGapTeacherPort = {
    proposeResolution(request) {
      teacherCallCount += 1;
      const serialized = JSON.stringify(request);
      if (serialized.includes("g-gate-approve-1") || serialized.includes("gate-approval-ctrl")) {
        observedSecretLeak = true;
      }
      const approvalNode = request.nodes.find(
        (node) =>
          node.attributes.category === "approval_gate" &&
          node.attributes.status === "awaiting_signoff" &&
          node.actions.includes("activate")
      );
      if (approvalNode === undefined) {
        return { status: "declined", reason: "No awaiting approval_gate control visible." };
      }
      return {
        status: "proposed",
        action: "activate",
        targetNodeId: approvalNode.nodeId,
        rationale: "Activate awaiting approval_gate control to authorize the release batch."
      };
    }
  };

  const gapStep = coldAttempt.steps[coldAttempt.steps.length - 1]!;
  const beforeView = world1.currentView();
  const resolution = await resolveKnowledgeGap({
    gap: coldAttempt.finalDecision.gap,
    environment,
    workingMemory: gapStep.workingMemory,
    inferenceState: gapStep.inferenceState,
    goal,
    teacherOnGap: "auto",
    teacherPort: scriptedTeacher,
    proofTree: coldAttempt.finalDecision.proofTree
  });

  if (resolution.status !== "resolved" || resolution.source !== "teacher") {
    throw new Error(
      `benchmark.teacher_decay.expected_teacher_resolution: got "${resolution.status}".`
    );
  }

  const targetNodeId = resolution.targetNodeId;
  const targetRef =
    targetNodeId !== undefined ? gapStep.workingMemory.resolveRef(targetNodeId) : undefined;
  if (targetNodeId === undefined || targetRef === undefined) {
    throw new Error("benchmark.teacher_decay.missing_target_ref");
  }

  const execResult = world1.execute(resolution.action, { target: targetRef });
  if (!execResult.ok) {
    throw new Error(`benchmark.teacher_decay.execution_failed:${execResult.error ?? "unknown"}`);
  }
  const afterView = world1.currentView();
  const afterWm = ingestEnvironmentView({
    environment,
    view: afterView,
    previous: gapStep.workingMemory,
    lexicon: baseKb.lexicon,
    groundText: (groundInput) =>
      groundAttributeText({
        nodeId: groundInput.nodeId,
        attribute: groundInput.attribute,
        text: groundInput.text,
        lexicon: groundInput.lexicon ?? baseKb.lexicon,
        stepIndex: groundInput.stepIndex,
        observedAtMs: groundInput.observedAtMs
      }),
    viewSequence: 1,
    observedAtMs: 1_000
  });
  const run1DecisionMs = performance.now() - run1StartMs;

  const sample1: ObservedTransitionSample = {
    sampleId: "surprise-run-1-step-0",
    contextKey: "release-gate-alpha",
    beforeObservations: gapStep.workingMemory.observations,
    action: resolution.action,
    targetNodeId,
    params: { target: targetNodeId },
    afterObservations: afterWm.observations,
    stateDiff: afterWm.diffFromPrevious!,
    outcome: "matched",
    observedAtMs: 1_000
  };

  const induced = induceTransitionRuleFromSamples({
    ruleId: "l2_5.trans.authorize-approval-gate",
    samples: [sample1],
    environment,
    layer: "l2_5_workspace",
    name: "Activate awaiting approval_gate release control",
    description: "Induced via typed LGG from Run #1 teacher resolution.",
    source: "benchmark.teacher_on_gap",
    nowMs: 1_000
  });
  if (!induced.ok || induced.rule === undefined) {
    throw new Error(`benchmark.teacher_decay.induction_failed:${induced.reasons.join("; ")}`);
  }

  const promotion = evaluateAndPromoteRule({
    candidate: induced.rule,
    basePacks,
    environment,
    verificationRecordings: [
      {
        recordingId: "rec.surprise-run-1",
        beforeView,
        afterView,
        action: resolution.action,
        targetRef,
        params: {},
        contextKey: "release-gate-alpha",
        outcome: "matched",
        observedAtMs: 1_000
      }
    ],
    nowMs: 1_000
  });
  if (!promotion.accepted || promotion.promotedRule === undefined) {
    throw new Error(`benchmark.teacher_decay.promotion_failed:${promotion.reasons.join("; ")}`);
  }

  const learnedPayload: KnowledgePackDigestInput = {
    schemaVersion: "1.0.0",
    id: "fluxiq.workspace.release-gate-learned",
    version: "0.1.0",
    name: "Workspace Learned Approval Gate Pack",
    description: "Workspace-learned L2.5 pack induced from Teacher-on-Gap resolution.",
    layer: "l2_5_workspace",
    dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id, sharedL2Pack.id],
    facts: [],
    lexicon: [],
    rules: [promotion.promotedRule]
  };
  const learnedPack = knowledgePackSchema.parse({
    ...learnedPayload,
    digest: computeKnowledgePackDigest(learnedPayload)
  });

  const learnedVerification = verifyKnowledgeBase(
    [...basePacks, learnedPack],
    environment,
    { rejectShadowedRules: true }
  );
  const learnedKb = compileKnowledgeBase([...basePacks, learnedPack], environment);

  // Run #2: Repeat execution on primary release gate -> 0 teacher calls
  const world2 = new SyntheticWorld(environment, primarySpec);
  const run2 = runSymbolicBenchmarkLoop({
    environment,
    world: world2,
    kb: learnedKb,
    goal
  });

  // Run #3: Unseen variant release gate (new refs, new heading, distractors, cluster tag) -> 0 teacher calls
  const variantSpec = createSurpriseReleaseGateSpec({ variant: "unseen_variant" });
  const world3 = new SyntheticWorld(environment, variantSpec);
  const run3 = runSymbolicBenchmarkLoop({
    environment,
    world: world3,
    kb: learnedKb,
    goal
  });

  const runs: TeacherDecayRunPoint[] = [
    {
      runIndex: 1,
      label: "Run #1 (Cold surprise control -> teacher + LGG induction)",
      passed: world1.currentScreen() === "release_authorized",
      teacherCalls: teacherCallCount,
      cumulativeTeacherCalls: teacherCallCount,
      decisionMs: round(run1DecisionMs, 3),
      winningRuleId: promotion.promotedRule.id,
      resolutionSource: "teacher_then_induced"
    },
    {
      runIndex: 2,
      label: "Run #2 (Same environment -> learned L2.5 rule)",
      passed: run2.status === "achieved" && world2.currentScreen() === "release_authorized",
      teacherCalls: 0,
      cumulativeTeacherCalls: teacherCallCount,
      decisionMs: round(run2.totalDecisionMs, 3),
      winningRuleId: run2.steps[0]?.decision.proofTree.winner?.ruleId ?? "none",
      resolutionSource: "learned_l2_5_rule"
    },
    {
      runIndex: 3,
      label: "Run #3 (Unseen variant -> new refs & distractors)",
      passed: run3.status === "achieved" && world3.currentScreen() === "release_authorized",
      teacherCalls: 0,
      cumulativeTeacherCalls: teacherCallCount,
      decisionMs: round(run3.totalDecisionMs, 3),
      winningRuleId: run3.steps[0]?.decision.proofTree.winner?.ruleId ?? "none",
      resolutionSource: "learned_l2_5_rule"
    }
  ];

  return {
    scenarioId: environment.id,
    inducedRuleId: promotion.promotedRule.id,
    promotedGrade: promotion.nextGrade,
    staticVerifierIssues: learnedVerification.issues.length,
    teacherRequestSecretFree: !observedSecretLeak,
    runs
  };
}
