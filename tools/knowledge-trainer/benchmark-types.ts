import type { EvidenceGrade } from "../../packages/contracts/src/connections.ts";

/**
 * Estimated reference parameters for an LLM-every-step baseline.
 * Uses FluxIQ's documented `claude-haiku-5-5` pricing ($0.10/MTok input, $0.50/MTok output,
 * $0.01/MTok cache hit) and typical per-decision token/latency profiles.
 * Clearly marked `estimated: true` in all benchmark outputs.
 */
export const REFERENCE_LLM_BASELINE_MODEL = Object.freeze({
  estimated: true as const,
  modelName: "claude-haiku-5-5",
  inputUsdPerMTok: 0.1,
  outputUsdPerMTok: 0.5,
  cacheHitUsdPerMTok: 0.01,
  assumedInputTokensPerDecision: 2_500,
  assumedOutputTokensPerDecision: 250,
  assumedCachedFractionAfterStep1: 0.6,
  assumedLatencyMsPerDecision: 850
});

/** Measured metrics for one synthetic environment in the Cold L2 symbolic benchmark. */
export type ColdL2EnvironmentMetrics = {
  readonly scenarioId: string;
  readonly title: string;
  readonly passed: boolean;
  readonly finalScreen: string;
  readonly expectedFinalScreen: string;
  readonly decisions: number;
  readonly actionsExecuted: number;
  readonly rulesEvaluated: number;
  readonly totalDecisionMs: number;
  readonly medianDecisionMs: number;
  readonly wallClockMs: number;
  readonly staticVerifierIssues: number;
  readonly llmCalls: 0;
  readonly proofTreeCoveragePct: number;
};

/** Measured Store A -> compiled MethodRule chunk -> unseen Store B transfer comparison. */
export type ChunkedTransferMetrics = {
  readonly chunkId: string;
  readonly sourceScenarioId: string;
  readonly targetScenarioId: string;
  readonly passed: boolean;
  readonly staticVerifierIssues: number;
  readonly baselineRulesEvaluated: number;
  readonly chunkedRulesEvaluated: number;
  readonly evaluationReductionCount: number;
  readonly evaluationReductionPct: number;
  readonly chunkFiredSteps: number;
  readonly fallbackSteps: number;
  readonly baselineTotalDecisionMs: number;
  readonly chunkedTotalDecisionMs: number;
  readonly chunkedMedianDecisionMs: number;
  readonly llmCalls: 0;
};

/** Measured native-speed compiled Flow replay on Store A Run #2. */
export type CompiledFlowReplayMetrics = {
  readonly scenarioId: string;
  readonly flowId: string;
  readonly flowDigest: string;
  readonly offlineVerificationOk: boolean;
  readonly offlineVerificationIssues: number;
  readonly passed: boolean;
  readonly stepsExecuted: number;
  readonly reasoningDecisions: 0;
  readonly llmCalls: 0;
  readonly replayWallClockMs: number;
};

/** Single point on the Teacher-on-Gap learning cost decay curve. */
export type TeacherDecayRunPoint = {
  readonly runIndex: number;
  readonly label: string;
  readonly passed: boolean;
  readonly teacherCalls: number;
  readonly cumulativeTeacherCalls: number;
  readonly decisionMs: number;
  readonly winningRuleId: string;
  readonly resolutionSource: "teacher_then_induced" | "learned_l2_5_rule";
};

/** Measured Teacher-on-Gap escalation, LGG induction, Static Verifier promotion, and cost decay. */
export type TeacherCostDecayMetrics = {
  readonly scenarioId: string;
  readonly inducedRuleId: string;
  readonly promotedGrade: EvidenceGrade;
  readonly staticVerifierIssues: number;
  readonly teacherRequestSecretFree: boolean;
  readonly runs: readonly TeacherDecayRunPoint[];
};

/** One scale point comparing estimated LLM-every-step vs. measured symbolic execution. */
export type ReferenceScalingCurveRow = {
  readonly suiteRuns: number;
  readonly llmEveryStepEstimatedCostUsd: number;
  readonly llmEveryStepEstimatedSeconds: number;
  readonly symbolicColdL2CostUsd: 0;
  readonly symbolicColdL2ProjectedSeconds: number;
  readonly symbolicTeacherOnGapEstimatedCostUsd: number;
  readonly symbolicFlowReplayCostUsd: 0;
  readonly symbolicFlowReplayProjectedSeconds: number;
};

/** Estimated LLM-every-step reference comparison paired with measured symbolic speedup ratios. */
export type ReferenceLlmBaselineComparison = {
  readonly estimated: true;
  readonly modelName: string;
  readonly totalSuiteDecisions: number;
  readonly perDecisionUncachedCostUsd: number;
  readonly perDecisionCachedCostUsd: number;
  readonly estimatedSuiteCostUsd: number;
  readonly estimatedSuiteLatencyMs: number;
  readonly measuredSymbolicColdDecisionMs: number;
  readonly estimatedSpeedupFactor: number;
  readonly scalingCurve: readonly ReferenceScalingCurveRow[];
};

/** Complete reproducible 5-environment A/B benchmark report. */
export type SymbolicAbBenchmarkReport = {
  readonly generatedAtIso: string;
  readonly globalModelId: string;
  readonly globalModelDigest: string;
  readonly sharedL2PackId: string;
  readonly sharedL2PackDigest: string;
  readonly coldL2: {
    readonly environments: readonly ColdL2EnvironmentMetrics[];
    readonly passedCount: number;
    readonly totalCount: number;
    readonly totalDecisions: number;
    readonly totalActionsExecuted: number;
    readonly totalRulesEvaluated: number;
    readonly overallMedianDecisionMs: number;
    readonly totalDecisionMs: number;
    readonly totalWallClockMs: number;
    readonly totalStaticVerifierIssues: number;
    readonly totalLlmCalls: 0;
    readonly overallProofTreeCoveragePct: number;
  };
  readonly chunkedTransfer: ChunkedTransferMetrics;
  readonly compiledFlowReplay: CompiledFlowReplayMetrics;
  readonly teacherCostDecay: TeacherCostDecayMetrics;
  readonly referenceLlmBaseline: ReferenceLlmBaselineComparison;
};
