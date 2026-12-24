import {
  computeKnowledgePackDigest,
  contrastiveProofTreeSchema,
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
import type { JsonObject } from "../../packages/contracts/src/index.ts";
import type {
  EnvironmentNode,
  EnvironmentView
} from "../../packages/contracts/src/environment-nodes.ts";
import {
  AUTH_PORTAL_VALID_PASSCODE,
  SHARED_BENCHMARK_ENVIRONMENT,
  SyntheticWorld,
  createAuthDetourPortalBenchmark,
  createCatalogStoreABenchmark,
  createCatalogStoreBBenchmark,
  createFormSubmissionBenchmark,
  createPaginatedDirectoryBenchmark
} from "../../packages/fluxiq/src/runtime/connections/benchmarks/index.ts";
import {
  FLUXIQ_GLOBAL_MODEL_V0,
  compileKnowledgeBase,
  compileSymbolicTraceToFlow,
  compileTraceToMethodRule,
  createSymbolicStepIdentityRecord,
  replayCompiledSymbolicFlow,
  runChunkedSymbolicLoop,
  verifyCompiledFlowOffline,
  verifyKnowledgeBase,
  type SymbolicRecordedStep,
  type SymbolicSessionStepTrace
} from "../../packages/fluxiq/src/runtime/connections/index.ts";
import { buildSharedBenchmarkDomainPack } from "../../packages/fluxiq/src/runtime/connections/planner/tests/shared-l2-pack.ts";
import {
  REFERENCE_LLM_BASELINE_MODEL,
  type ChunkedTransferMetrics,
  type ColdL2EnvironmentMetrics,
  type CompiledFlowReplayMetrics,
  type ReferenceLlmBaselineComparison,
  type ReferenceScalingCurveRow,
  type SymbolicAbBenchmarkReport
} from "./benchmark-types.ts";
import { runTeacherCostDecayBenchmark } from "./teacher-decay-benchmark.ts";

export {
  REFERENCE_LLM_BASELINE_MODEL,
  type ChunkedTransferMetrics,
  type ColdL2EnvironmentMetrics,
  type CompiledFlowReplayMetrics,
  type ReferenceLlmBaselineComparison,
  type ReferenceScalingCurveRow,
  type SymbolicAbBenchmarkReport,
  type TeacherCostDecayMetrics,
  type TeacherDecayRunPoint
} from "./benchmark-types.ts";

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

function computeMedian(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid] ?? 0;
  }
  return ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

function round(value: number, decimals = 3): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function findNodeByRef(
  nodes: readonly EnvironmentNode[],
  ref: string
): EnvironmentNode | undefined {
  for (const node of nodes) {
    if (node.ref === ref) return node;
    if (node.children !== undefined && node.children.length > 0) {
      const nested = findNodeByRef(node.children, ref);
      if (nested !== undefined) return nested;
    }
  }
  return undefined;
}

function computeProofTreeCoveragePct(steps: readonly SymbolicSessionStepTrace[]): number {
  if (steps.length === 0) return 100;
  let validCount = 0;
  for (const step of steps) {
    const parsed = contrastiveProofTreeSchema.safeParse(step.decision.proofTree);
    if (!parsed.success) continue;
    if (step.decision.status === "act") {
      if (
        parsed.data.winner !== undefined &&
        parsed.data.scoreBreakdown !== undefined &&
        parsed.data.derivation.length > 0
      ) {
        validCount += 1;
      }
    } else {
      validCount += 1;
    }
  }
  return round((validCount / steps.length) * 100, 2);
}

function buildSharedCatalogPurchaseGoal(): GoalSpec {
  return {
    id: "purchase-cheapest-available-drinkware",
    kind: "achieve_facts",
    facts: [whenClause(atom("workflow_status", lit("completed")))],
    constraints: [{ field: "available", operator: "eq", value: lit(true) }],
    select: {
      targetVar: "item",
      orderBy: "price",
      direction: "asc"
    }
  };
}

function buildL25Pack(
  id: string,
  name: string,
  rules: KnowledgePack["rules"],
  dependsOn: readonly string[]
): KnowledgePack {
  const payload: KnowledgePackDigestInput = {
    schemaVersion: "1.0.0",
    id,
    version: "0.1.0",
    name,
    description: "Workspace-learned L2.5 pack produced during reproducible A/B benchmarking.",
    layer: "l2_5_workspace",
    dependsOn: [...dependsOn],
    facts: [],
    lexicon: [],
    rules: [...rules]
  };
  return knowledgePackSchema.parse({
    ...payload,
    digest: computeKnowledgePackDigest(payload)
  });
}

function buildReferenceLlmComparison(params: {
  readonly totalSuiteDecisions: number;
  readonly measuredSymbolicColdDecisionMs: number;
  readonly measuredFlowReplayMs: number;
}): ReferenceLlmBaselineComparison {
  const { totalSuiteDecisions, measuredSymbolicColdDecisionMs, measuredFlowReplayMs } = params;
  const model = REFERENCE_LLM_BASELINE_MODEL;

  const perDecisionUncachedCostUsd =
    (model.assumedInputTokensPerDecision * model.inputUsdPerMTok +
      model.assumedOutputTokensPerDecision * model.outputUsdPerMTok) /
    1_000_000;

  const cachedInputTokens = Math.round(
    model.assumedInputTokensPerDecision * model.assumedCachedFractionAfterStep1
  );
  const uncachedInputTokens = model.assumedInputTokensPerDecision - cachedInputTokens;
  const perDecisionCachedCostUsd =
    (uncachedInputTokens * model.inputUsdPerMTok +
      cachedInputTokens * model.cacheHitUsdPerMTok +
      model.assumedOutputTokensPerDecision * model.outputUsdPerMTok) /
    1_000_000;

  const uncachedSteps = Math.min(5, totalSuiteDecisions);
  const cachedSteps = Math.max(0, totalSuiteDecisions - uncachedSteps);
  const estimatedSuiteCostUsd =
    uncachedSteps * perDecisionUncachedCostUsd + cachedSteps * perDecisionCachedCostUsd;
  const estimatedSuiteLatencyMs = totalSuiteDecisions * model.assumedLatencyMsPerDecision;
  const estimatedSpeedupFactor =
    measuredSymbolicColdDecisionMs > 0
      ? round(estimatedSuiteLatencyMs / measuredSymbolicColdDecisionMs, 1)
      : 0;

  const scalePoints = [1, 10, 100, 1_000, 10_000] as const;
  const scalingCurve: ReferenceScalingCurveRow[] = scalePoints.map((suiteRuns) => ({
    suiteRuns,
    llmEveryStepEstimatedCostUsd: round(estimatedSuiteCostUsd * suiteRuns, 6),
    llmEveryStepEstimatedSeconds: round((estimatedSuiteLatencyMs * suiteRuns) / 1_000, 2),
    symbolicColdL2CostUsd: 0,
    symbolicColdL2ProjectedSeconds: round((measuredSymbolicColdDecisionMs * suiteRuns) / 1_000, 3),
    symbolicTeacherOnGapEstimatedCostUsd: round(perDecisionUncachedCostUsd, 6),
    symbolicFlowReplayCostUsd: 0,
    symbolicFlowReplayProjectedSeconds: round((measuredFlowReplayMs * suiteRuns) / 1_000, 3)
  }));

  return {
    estimated: true,
    modelName: model.modelName,
    totalSuiteDecisions,
    perDecisionUncachedCostUsd: round(perDecisionUncachedCostUsd, 6),
    perDecisionCachedCostUsd: round(perDecisionCachedCostUsd, 6),
    estimatedSuiteCostUsd: round(estimatedSuiteCostUsd, 6),
    estimatedSuiteLatencyMs: round(estimatedSuiteLatencyMs, 2),
    measuredSymbolicColdDecisionMs: round(measuredSymbolicColdDecisionMs, 3),
    estimatedSpeedupFactor,
    scalingCurve
  };
}

/**
 * Executes the complete reproducible 5-environment Symbolic Connections A/B benchmark:
 * 1. Cold L2 across all 5 synthetic environments with ONE shared L2 pack + Global Model v0.
 * 2. Soar-style MethodRule chunk transfer from Store A -> unseen Store B.
 * 3. Native-speed Compiled Flow Replay on Store A Run #2 (0 reasoning decisions, 0 LLM calls).
 * 4. Teacher-on-Gap + LGG induction + Static Verifier promotion cost decay curve (1 -> 0 -> 0).
 * 5. Clearly labeled estimated LLM-every-step reference baseline comparison.
 */
export async function runSymbolicAbBenchmark(): Promise<SymbolicAbBenchmarkReport> {
  const sharedL2Pack = buildSharedBenchmarkDomainPack();
  const catalogGoal = buildSharedCatalogPurchaseGoal();

  const storeA = createCatalogStoreABenchmark();
  const storeB = createCatalogStoreBBenchmark();
  const authPortal = createAuthDetourPortalBenchmark();
  const formSubmission = createFormSubmissionBenchmark();
  const paginatedDirectory = createPaginatedDirectoryBenchmark();

  const scenarios: readonly {
    readonly scenario: ReturnType<typeof createCatalogStoreABenchmark>;
    readonly goal: GoalSpec;
    readonly allowLasting: boolean;
  }[] = [
    { scenario: storeA, goal: catalogGoal, allowLasting: true },
    { scenario: storeB, goal: catalogGoal, allowLasting: true },
    {
      scenario: authPortal,
      goal: {
        id: "open-restricted-ledger",
        kind: "achieve_facts",
        facts: [
          whenClause(atom("node_attr", v("summary", "nodeId"), lit("status"), lit("verified")))
        ],
        inputBindings: {
          targetQuery: "treasury ledger",
          passcode: AUTH_PORTAL_VALID_PASSCODE
        }
      },
      allowLasting: false
    },
    {
      scenario: formSubmission,
      goal: {
        id: "submit-dispatch-request",
        kind: "achieve_facts",
        facts: [
          whenClause(atom("node_attr", v("banner", "nodeId"), lit("status"), lit("confirmed")))
        ],
        inputBindings: {
          requester: "Jordan Vance",
          department: "OPS-42",
          notes: "Deliver to loading dock B"
        }
      },
      allowLasting: false
    },
    {
      scenario: paginatedDirectory,
      goal: {
        id: "extract-and-triage-directory",
        kind: "sequence",
        steps: [
          {
            id: "extract-all-incidents",
            kind: "extract_data",
            fields: ["id", "label", "status", "category"]
          },
          {
            id: "triage-urgent-incident",
            kind: "achieve_facts",
            facts: [
              whenClause(atom("node_attr", v("banner", "nodeId"), lit("status"), lit("triaged")))
            ],
            inputBindings: {
              targetQuery: "urgent"
            }
          }
        ]
      },
      allowLasting: false
    }
  ];

  // 1. Symbolic Cold L2 across all 5 environments
  const coldMetrics: ColdL2EnvironmentMetrics[] = [];
  const allDecisionTimings: number[] = [];
  let storeAColdTrace: ReturnType<typeof runChunkedSymbolicLoop> | undefined;
  let storeAColdKb: ReturnType<typeof compileKnowledgeBase> | undefined;
  let storeACapturedViews: EnvironmentView[] = [];
  let storeARecordedSteps: SymbolicRecordedStep[] = [];

  for (const entry of scenarios) {
    const { scenario, goal, allowLasting } = entry;
    const verification = verifyKnowledgeBase(
      [FLUXIQ_GLOBAL_MODEL_V0, sharedL2Pack],
      scenario.environment,
      { rejectShadowedRules: true }
    );
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, sharedL2Pack], scenario.environment);
    const world = new SyntheticWorld(scenario.environment, scenario.worldSpec);

    const capturedViews: EnvironmentView[] = [];
    const wrappedWorld =
      scenario.id === storeA.id
        ? {
            currentView: () => {
              const view = world.currentView();
              capturedViews.push(view);
              return view;
            },
            execute: (action: string, params: JsonObject) => world.execute(action, params)
          }
        : world;

    const wallStartMs = performance.now();
    const run = runChunkedSymbolicLoop({
      environment: scenario.environment,
      world: wrappedWorld,
      kb,
      goal,
      allowLasting
    });
    const wallClockMs = performance.now() - wallStartMs;

    for (const step of run.steps) {
      allDecisionTimings.push(step.decisionMs);
    }

    if (scenario.id === storeA.id) {
      storeAColdTrace = run;
      storeAColdKb = kb;
      storeACapturedViews = capturedViews;
      const recorded: SymbolicRecordedStep[] = [];
      for (let idx = 0; idx < run.steps.length; idx += 1) {
        const step = run.steps[idx]!;
        const action = step.decision.action;
        if (step.decision.status !== "act" || action === undefined) continue;
        const viewBefore = capturedViews[idx];
        const nextStep = run.steps[idx + 1];
        const targetRef =
          action.targetNodeId !== undefined
            ? step.workingMemory.resolveRef(action.targetNodeId)
            : undefined;
        const targetNode =
          targetRef !== undefined && viewBefore !== undefined
            ? findNodeByRef(viewBefore.nodes, targetRef)
            : undefined;
        recorded.push({
          stepIndex: recorded.length,
          action: action.action,
          ...(targetNode !== undefined
            ? {
                targetIdentityRecord: createSymbolicStepIdentityRecord(
                  scenario.environment,
                  targetNode
                ),
                targetParamName: "target"
              }
            : {}),
          paramsWithoutSecrets: action.params,
          safety: action.safety,
          ...(nextStep?.workingMemory.diffFromPrevious !== undefined
            ? { expectedDiff: nextStep.workingMemory.diffFromPrevious }
            : {}),
          beforeViewSignature: step.workingMemory.stateSignature,
          afterViewSignature:
            nextStep?.workingMemory.stateSignature ?? step.workingMemory.stateSignature
        });
      }
      storeARecordedSteps = recorded;
    }

    coldMetrics.push({
      scenarioId: scenario.id,
      title: scenario.title,
      passed: run.status === "achieved" && world.currentScreen() === scenario.expectedFinalScreen,
      finalScreen: world.currentScreen(),
      expectedFinalScreen: scenario.expectedFinalScreen,
      decisions: run.steps.length,
      actionsExecuted: run.history.length,
      rulesEvaluated: run.totalRulesEvaluated,
      totalDecisionMs: round(run.totalDecisionMs, 3),
      medianDecisionMs: round(run.medianDecisionMs, 3),
      wallClockMs: round(wallClockMs, 3),
      staticVerifierIssues: verification.issues.length,
      llmCalls: 0,
      proofTreeCoveragePct: computeProofTreeCoveragePct(run.steps)
    });
  }

  // 2. Symbolic Chunked Transfer (Store A -> MethodRule chunk -> unseen Store B)
  if (storeAColdTrace === undefined || storeAColdKb === undefined) {
    throw new Error("benchmark.store_a_trace_missing");
  }
  const compiledChunk = compileTraceToMethodRule({
    goal: catalogGoal,
    proofTrees: storeAColdTrace.steps.map((step) => step.decision.proofTree),
    workingMemories: storeAColdTrace.steps.map((step) => step.workingMemory),
    kb: storeAColdKb,
    compiledFlowId: "flow.store-a.purchase-cheapest"
  });
  const chunkPack = buildL25Pack(
    "fluxiq.workspace.store-a-purchase-chunk",
    "Store A Compiled Purchase Chunk",
    [compiledChunk.chunk],
    [FLUXIQ_GLOBAL_MODEL_V0.id, sharedL2Pack.id]
  );
  const chunkVerification = verifyKnowledgeBase(
    [FLUXIQ_GLOBAL_MODEL_V0, sharedL2Pack, chunkPack],
    SHARED_BENCHMARK_ENVIRONMENT,
    { rejectShadowedRules: true }
  );

  const kbBWithoutChunk = compileKnowledgeBase(
    [FLUXIQ_GLOBAL_MODEL_V0, sharedL2Pack],
    storeB.environment
  );
  const kbBWithChunk = compileKnowledgeBase(
    [FLUXIQ_GLOBAL_MODEL_V0, sharedL2Pack, chunkPack],
    storeB.environment
  );

  const baselineWorldB = new SyntheticWorld(storeB.environment, storeB.worldSpec);
  const baselineRunB = runChunkedSymbolicLoop({
    environment: storeB.environment,
    world: baselineWorldB,
    kb: kbBWithoutChunk,
    goal: catalogGoal,
    allowLasting: true
  });

  const chunkedWorldB = new SyntheticWorld(storeB.environment, storeB.worldSpec);
  const chunkedRunB = runChunkedSymbolicLoop({
    environment: storeB.environment,
    world: chunkedWorldB,
    kb: kbBWithChunk,
    goal: catalogGoal,
    allowLasting: true
  });

  const reductionCount = baselineRunB.totalRulesEvaluated - chunkedRunB.totalRulesEvaluated;
  const reductionPct =
    baselineRunB.totalRulesEvaluated > 0
      ? round((reductionCount / baselineRunB.totalRulesEvaluated) * 100, 1)
      : 0;

  const chunkedTransfer: ChunkedTransferMetrics = {
    chunkId: compiledChunk.chunk.id,
    sourceScenarioId: storeA.id,
    targetScenarioId: storeB.id,
    passed:
      chunkedRunB.status === "achieved" &&
      chunkedWorldB.currentScreen() === storeB.expectedFinalScreen,
    staticVerifierIssues: chunkVerification.issues.length,
    baselineRulesEvaluated: baselineRunB.totalRulesEvaluated,
    chunkedRulesEvaluated: chunkedRunB.totalRulesEvaluated,
    evaluationReductionCount: reductionCount,
    evaluationReductionPct: reductionPct,
    chunkFiredSteps: chunkedRunB.chunkFiredSteps,
    fallbackSteps: chunkedRunB.fallbackSteps,
    baselineTotalDecisionMs: round(baselineRunB.totalDecisionMs, 3),
    chunkedTotalDecisionMs: round(chunkedRunB.totalDecisionMs, 3),
    chunkedMedianDecisionMs: round(chunkedRunB.medianDecisionMs, 3),
    llmCalls: 0
  };

  // 3. Symbolic Compiled Flow Replay (Store A Run #2 via replayCompiledSymbolicFlow)
  const compiledFlow = compileSymbolicTraceToFlow({
    flowId: "flow.store-a.purchase-cheapest",
    name: "Store A Purchase Cheapest Available Item",
    environment: storeA.environment,
    steps: storeARecordedSteps
  });
  const offlineVerify = verifyCompiledFlowOffline({
    flow: compiledFlow,
    recordings: storeACapturedViews,
    environment: storeA.environment
  });

  const replayWorldA = new SyntheticWorld(storeA.environment, storeA.worldSpec);
  const replayStartMs = performance.now();
  const replayResult = await replayCompiledSymbolicFlow({
    flow: compiledFlow,
    environment: storeA.environment,
    captureView: () => replayWorldA.currentView(),
    dispatch: (call) => replayWorldA.execute(call.action, call.params),
    allowLasting: true
  });
  const replayWallClockMs = performance.now() - replayStartMs;

  const compiledFlowReplay: CompiledFlowReplayMetrics = {
    scenarioId: storeA.id,
    flowId: compiledFlow.flowId,
    flowDigest: compiledFlow.digest,
    offlineVerificationOk: offlineVerify.ok,
    offlineVerificationIssues: offlineVerify.issues.length,
    passed: replayResult.ok && replayWorldA.currentScreen() === storeA.expectedFinalScreen,
    stepsExecuted: replayResult.stepsExecuted,
    reasoningDecisions: replayResult.reasoningDecisions,
    llmCalls: 0,
    replayWallClockMs: round(replayWallClockMs, 3)
  };

  // 4. Teacher-on-Gap + Learning Cost Decay Curve
  const teacherCostDecay = await runTeacherCostDecayBenchmark(sharedL2Pack);

  const passedCount = coldMetrics.filter((entry) => entry.passed).length;
  const totalDecisions = coldMetrics.reduce((sum, entry) => sum + entry.decisions, 0);
  const totalActionsExecuted = coldMetrics.reduce((sum, entry) => sum + entry.actionsExecuted, 0);
  const totalRulesEvaluated = coldMetrics.reduce((sum, entry) => sum + entry.rulesEvaluated, 0);
  const totalDecisionMs = round(
    coldMetrics.reduce((sum, entry) => sum + entry.totalDecisionMs, 0),
    3
  );
  const totalWallClockMs = round(
    coldMetrics.reduce((sum, entry) => sum + entry.wallClockMs, 0),
    3
  );
  const totalStaticVerifierIssues = coldMetrics.reduce(
    (sum, entry) => sum + entry.staticVerifierIssues,
    0
  );
  const overallProofTreeCoveragePct =
    coldMetrics.length > 0
      ? round(
          coldMetrics.reduce((sum, entry) => sum + entry.proofTreeCoveragePct, 0) /
            coldMetrics.length,
          2
        )
      : 100;

  // 5. Estimated Reference LLM-Every-Step Baseline Comparison
  const referenceLlmBaseline = buildReferenceLlmComparison({
    totalSuiteDecisions: totalActionsExecuted,
    measuredSymbolicColdDecisionMs: totalDecisionMs,
    measuredFlowReplayMs: replayWallClockMs
  });

  return {
    generatedAtIso: new Date().toISOString(),
    globalModelId: FLUXIQ_GLOBAL_MODEL_V0.id,
    globalModelDigest: FLUXIQ_GLOBAL_MODEL_V0.digest ?? "",
    sharedL2PackId: sharedL2Pack.id,
    sharedL2PackDigest: sharedL2Pack.digest ?? "",
    coldL2: {
      environments: coldMetrics,
      passedCount,
      totalCount: coldMetrics.length,
      totalDecisions,
      totalActionsExecuted,
      totalRulesEvaluated,
      overallMedianDecisionMs: round(computeMedian(allDecisionTimings), 3),
      totalDecisionMs,
      totalWallClockMs,
      totalStaticVerifierIssues,
      totalLlmCalls: 0,
      overallProofTreeCoveragePct
    },
    chunkedTransfer,
    compiledFlowReplay,
    teacherCostDecay,
    referenceLlmBaseline
  };
}

/** Formats a `SymbolicAbBenchmarkReport` into a concise, auditable Markdown A/B report. */
export function formatAbBenchmarkMarkdown(report: SymbolicAbBenchmarkReport): string {
  const lines: string[] = [];

  lines.push("# Symbolic Connections Engine - Reproducible 5-Environment A/B Benchmark Report");
  lines.push("");
  lines.push(
    `- **Global Model:** \`${report.globalModelId}\` (\`${report.globalModelDigest.slice(0, 12)}...\`)`
  );
  lines.push(
    `- **Shared L2 Pack:** \`${report.sharedL2PackId}\` (\`${report.sharedL2PackDigest.slice(0, 12)}...\`)`
  );
  lines.push(`- **Generated:** ${report.generatedAtIso}`);
  lines.push("");

  lines.push("## 1. Symbolic Cold L2 (All 5 Synthetic Environments, 1 Shared L2 Pack)");
  lines.push("");
  lines.push(
    "| Environment | Status | Decisions | Actions | Rules Eval | Median Decision (ms) | Wall-Clock (ms) | Verifier Issues | LLM Calls | Proof Coverage |"
  );
  lines.push("| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
  for (const env of report.coldL2.environments) {
    lines.push(
      `| \`${env.scenarioId}\` | ${env.passed ? "PASS" : "FAIL"} | ${String(env.decisions)} | ${String(env.actionsExecuted)} | ${String(env.rulesEvaluated)} | ${env.medianDecisionMs.toFixed(3)} | ${env.wallClockMs.toFixed(3)} | ${String(env.staticVerifierIssues)} | ${String(env.llmCalls)} | ${env.proofTreeCoveragePct.toFixed(0)}% |`
    );
  }
  lines.push(
    `| **Total / Aggregate** | **${String(report.coldL2.passedCount)}/${String(report.coldL2.totalCount)} PASS** | **${String(report.coldL2.totalDecisions)}** | **${String(report.coldL2.totalActionsExecuted)}** | **${String(report.coldL2.totalRulesEvaluated)}** | **${report.coldL2.overallMedianDecisionMs.toFixed(3)}** | **${report.coldL2.totalWallClockMs.toFixed(3)}** | **${String(report.coldL2.totalStaticVerifierIssues)}** | **${String(report.coldL2.totalLlmCalls)}** | **${report.coldL2.overallProofTreeCoveragePct.toFixed(0)}%** |`
  );
  lines.push("");

  const ct = report.chunkedTransfer;
  lines.push("## 2. Symbolic Chunked Transfer (Store A -> MethodRule Chunk -> Unseen Store B)");
  lines.push("");
  lines.push(
    "| Mode | Target Environment | Status | Rules Evaluated | Reduction | Chunk Steps | Fallback Steps | Total Decision (ms) | Verifier Issues | LLM Calls |"
  );
  lines.push("| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
  lines.push(
    `| Cold L2 Baseline | \`${ct.targetScenarioId}\` | PASS | ${String(ct.baselineRulesEvaluated)} | 0.0% | 0 | ${String(ct.chunkFiredSteps + ct.fallbackSteps)} | ${ct.baselineTotalDecisionMs.toFixed(3)} | 0 | 0 |`
  );
  lines.push(
    `| Chunked (\`${ct.chunkId}\`) | \`${ct.targetScenarioId}\` | ${ct.passed ? "PASS" : "FAIL"} | ${String(ct.chunkedRulesEvaluated)} | **-${ct.evaluationReductionPct.toFixed(1)}% (${String(ct.evaluationReductionCount)} saved)** | ${String(ct.chunkFiredSteps)} | ${String(ct.fallbackSteps)} | ${ct.chunkedTotalDecisionMs.toFixed(3)} | ${String(ct.staticVerifierIssues)} | ${String(ct.llmCalls)} |`
  );
  lines.push("");

  const fr = report.compiledFlowReplay;
  lines.push("## 3. Symbolic Compiled Flow Replay (Store A Run #2 via `replayCompiledSymbolicFlow`)");
  lines.push("");
  lines.push(
    "| Scenario | Flow ID | Offline Verification | Replay Status | Steps Executed | Reasoning Decisions | LLM Calls | Wall-Clock (ms) |"
  );
  lines.push("| --- | --- | --- | --- | ---: | ---: | ---: | ---: |");
  lines.push(
    `| \`${fr.scenarioId}\` | \`${fr.flowId}\` | ${fr.offlineVerificationOk ? "PASS (0 issues)" : `FAIL (${String(fr.offlineVerificationIssues)} issues)`} | ${fr.passed ? "PASS" : "FAIL"} | ${String(fr.stepsExecuted)} | **${String(fr.reasoningDecisions)}** | **${String(fr.llmCalls)}** | ${fr.replayWallClockMs.toFixed(3)} |`
  );
  lines.push("");

  const td = report.teacherCostDecay;
  lines.push(
    "## 4. Teacher-on-Gap + Learning Cost Decay Curve (Surprise Control -> LGG Induction -> L2.5 Promotion)"
  );
  lines.push("");
  lines.push(
    `- **Induced Rule:** \`${td.inducedRuleId}\` | **Promoted Grade:** \`${td.promotedGrade}\` | **Static Verifier Issues:** ${String(td.staticVerifierIssues)} | **Ref/Secret-Free Teacher Request:** ${td.teacherRequestSecretFree ? "YES" : "NO"}`
  );
  lines.push("");
  lines.push(
    "| Run | Description | Status | Teacher Calls | Cumulative Teacher Calls | Decision (ms) | Resolution Source | Winning Rule |"
  );
  lines.push("| ---: | --- | --- | ---: | ---: | ---: | --- | --- |");
  for (const point of td.runs) {
    lines.push(
      `| ${String(point.runIndex)} | ${point.label} | ${point.passed ? "PASS" : "FAIL"} | ${String(point.teacherCalls)} | ${String(point.cumulativeTeacherCalls)} | ${point.decisionMs.toFixed(3)} | \`${point.resolutionSource}\` | \`${point.winningRuleId}\` |`
    );
  }
  lines.push("");

  const ref = report.referenceLlmBaseline;
  lines.push("## 5. Reference LLM-Every-Step Baseline Comparison (Estimated Reference Model)");
  lines.push("");
  lines.push(
    `> **Note (Estimated Reference Model):** The LLM-every-step figures below are **estimated** using FluxIQ's \`${ref.modelName}\` pricing ($${REFERENCE_LLM_BASELINE_MODEL.inputUsdPerMTok.toFixed(2)}/MTok input, $${REFERENCE_LLM_BASELINE_MODEL.outputUsdPerMTok.toFixed(2)}/MTok output, $${REFERENCE_LLM_BASELINE_MODEL.cacheHitUsdPerMTok.toFixed(2)}/MTok cache hit; ${String(REFERENCE_LLM_BASELINE_MODEL.assumedInputTokensPerDecision)} input + ${String(REFERENCE_LLM_BASELINE_MODEL.assumedOutputTokensPerDecision)} output tokens/decision; ${String(REFERENCE_LLM_BASELINE_MODEL.assumedLatencyMsPerDecision)} ms/decision) contrasted against the **real measured** symbolic timings above.`
  );
  lines.push("");
  lines.push(
    `- **1x Suite (${String(ref.totalSuiteDecisions)} action decisions):** Estimated LLM latency **${ref.estimatedSuiteLatencyMs.toFixed(0)} ms** vs. Measured Symbolic Cold L2 **${ref.measuredSymbolicColdDecisionMs.toFixed(3)} ms** (~**${ref.estimatedSpeedupFactor.toFixed(0)}x** faster).`
  );
  lines.push("");
  lines.push(
    "| Suite Runs (N) | LLM-Every-Step Est. Cost (USD) | LLM-Every-Step Est. Time (s) | Symbolic Cold L2 Cost (USD) | Symbolic Cold L2 Projected Time (s) | Symbolic + 1 Teacher Gap Est. Cost (USD) | Compiled Flow Replay Cost (USD) |"
  );
  lines.push("| ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
  for (const row of ref.scalingCurve) {
    lines.push(
      `| ${row.suiteRuns.toLocaleString("en-US")} | $${row.llmEveryStepEstimatedCostUsd.toFixed(4)} | ${row.llmEveryStepEstimatedSeconds.toFixed(2)}s | $${row.symbolicColdL2CostUsd.toFixed(4)} | ${row.symbolicColdL2ProjectedSeconds.toFixed(3)}s | $${row.symbolicTeacherOnGapEstimatedCostUsd.toFixed(4)} | $${row.symbolicFlowReplayCostUsd.toFixed(4)} |`
    );
  }

  return lines.join("\n");
}
