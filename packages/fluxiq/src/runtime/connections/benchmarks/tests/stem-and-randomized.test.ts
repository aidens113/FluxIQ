import { describe, expect, it } from "vitest";
import {
  RANDOMIZED_ARCHETYPES,
  generateRandomizedEnvironment,
  runRandomizedFluxNodeStressSuite,
  runStemCodingCiBenchmark,
  runStemMathBudgetBenchmark,
  runStemScienceLabBenchmark,
  validateSyntheticWorldViews
} from "../index.ts";

describe("Wave 4 STEM acceptance benchmarks (11-13)", () => {
  it("Benchmark 11 (stem_math_budget_and_tolerance): solves at 0 LLM calls with K3 false/unknown proofs", async () => {
    const report = await runStemMathBudgetBenchmark(20);
    expect(report.status).toBe("achieved");
    expect(report.selectedRef).toBe("item_good");
    expect(report.llmCalls).toBe(0);
    expect(report.warmMedianMs).toBeLessThan(2);
    console.info(`[Benchmark 11] decideOnly=${report.warmMedianMs.toFixed(3)}ms inf+decide=${report.warmStepTotalMs.toFixed(3)}ms`);

    expect(report.partOf3HopTruth).toBe("true");
    expect(report.contains3HopTruth).toBe("true");
    expect(report.memberOfSubsetTruth).toBe("true");
    expect(report.isARestrictedApprovedTruth).toBe("false");
    expect(report.memberOfBadApprovedTruth).toBe("false");
    expect(report.disjointPositiveNegativeTruth).toBe("true");
    expect(report.divByZeroTruth).toBe("unknown");
    expect(report.incompatibleUnitTruth).toBe("unknown");

    expect(report.lbToKg).toBeCloseTo(4.5359237, 6);
    expect(report.flOzToMl).toBeCloseTo(295.735295625, 5);
    expect(report.mathSubtotal).toBe(150);
    expect(report.mathPercentOf).toBe(15);
    expect(report.mathDelta).toBeCloseTo(0.0359237, 6);
    expect(report.withinToleranceTruth).toBe("true");
    expect(report.excludedDerived).toBe(true);
    expect(report.offlineVerified).toBe(true);
    expect(report.replayReasoningDecisions).toBe(0);
  });

  it("Benchmark 12 (stem_coding_ci_troubleshooting): propagates prevents over 3-hop requires, validates formats/temporal, blocks unsafe retry", async () => {
    const report = await runStemCodingCiBenchmark(20);
    expect(report.status).toBe("achieved");
    expect(report.actionsTaken).toEqual(["remediate_error", "retry_operation", "deploy_release"]);
    expect(report.llmCalls).toBe(0);
    expect(report.warmMedianMs).toBeLessThan(2);
    console.info(`[Benchmark 12] decideOnly=${report.warmMedianMs.toFixed(3)}ms inf+decide=${report.warmStepTotalMs.toFixed(3)}ms`);

    expect(report.requires3HopTruth).toBe("true");
    expect(report.prevents3HopTruth).toBe("true");
    expect(report.precedesTruth).toBe("true");
    expect(report.semverBadTruth).toBe("false");
    expect(report.semverGoodTruth).toBe("true");
    expect(report.uuidGoodTruth).toBe("true");
    expect(report.jsonBadTruth).toBe("false");
    expect(report.jsonGoodTruth).toBe("true");
    expect(report.leapYearBadTruth).toBe("false");
    expect(report.leapYearGoodTruth).toBe("true");
    expect(report.temporalBeforeTruth).toBe("true");
    expect(report.temporalDuringTruth).toBe("true");
    expect(report.temporalOverlapsTruth).toBe("true");
    expect(report.temporalTzLessTruth).toBe("unknown");
    expect(report.deployIdempotentTruth).toBe("false");
    expect(report.fetchIdempotentTruth).toBe("true");
    expect(report.unsafeAutoRetryDerived).toBe(true);
    expect(report.unsafeRetryDispatched).toBe(false);
    expect(report.offlineVerified).toBe(true);
    expect(report.replayReasoningDecisions).toBe(0);
  });

  it("Benchmark 13 (stem_science_lab_threshold_and_safety): exact affine units, frame-checked distance, blocks GHS hazard before dispatch", async () => {
    const report = await runStemScienceLabBenchmark(20);
    expect(report.status).toBe("achieved");
    expect(report.actionsTaken).toEqual(["abort_unsafe_mix", "trigger_cooling"]);
    expect(report.llmCalls).toBe(0);
    expect(report.warmMedianMs).toBeLessThan(2);
    console.info(`[Benchmark 13] decideOnly=${report.warmMedianMs.toFixed(3)}ms inf+decide=${report.warmStepTotalMs.toFixed(3)}ms`);

    expect(report.partOf3HopTruth).toBe("true");
    expect(report.temp230FToC).toBeCloseTo(110, 6);
    expect(report.tempMinus40FToC).toBeCloseTo(-40, 6);
    expect(report.temp0CToK).toBeCloseTo(273.15, 6);
    expect(report.tempMinus300CTruth).toBe("unknown");
    expect(report.pressure30PsiToKpa).toBeCloseTo(206.842718795, 5);
    expect(report.spatialSameFrameDist).toBeCloseTo(5, 6);
    expect(report.spatialMismatchFrameTruth).toBe("unknown");
    expect(report.acidBaseDisjointTruth).toBe("true");
    expect(report.unsafeMixBlockedBeforeDispatch).toBe(true);
    expect(report.coolingTriggered).toBe(true);
    expect(report.offlineVerified).toBe(true);
    expect(report.replayReasoningDecisions).toBe(0);
  });
});

describe("Randomized multi-environment FluxNode stress harness (5 archetypes x 5 seeds = 25 environments)", () => {
  const STRESS_SEEDS = [11, 29, 47, 83, 137] as const;

  it("generates deterministic contract-valid randomized views across all 5 archetypes", () => {
    for (const archetype of RANDOMIZED_ARCHETYPES) {
      const a = generateRandomizedEnvironment(STRESS_SEEDS[0], archetype);
      const b = generateRandomizedEnvironment(STRESS_SEEDS[0], archetype);
      expect(a.environment.id).toBe(b.environment.id);
      expect(a.worldSpec.screens).toEqual(b.worldSpec.screens);
      expect(a.goal).toEqual(b.goal);

      const report = validateSyntheticWorldViews(a.environment, a.worldSpec);
      for (const [screenId, issues] of Object.entries(report)) {
        expect(issues, `${archetype} -> ${screenId}`).toEqual([]);
      }
    }
  });

  it("solves 25/25 randomized environments via real runSymbolicFluxNode with offline verify and 0-decision Attempt-2 replay", async () => {
    const suite = await runRandomizedFluxNodeStressSuite({
      seeds: STRESS_SEEDS,
      archetypes: RANDOMIZED_ARCHETYPES,
      verifyPermissionRefusal: true
    });

    const failedRuns = suite.runs.filter((r) => !r.solved || !r.offlineVerified || !r.replayOk || !r.permissionRefusalVerified);
    expect(failedRuns, JSON.stringify(failedRuns, null, 2)).toEqual([]);

    expect(suite.totalRuns).toBe(25);
    expect(suite.solvedTotal).toBe(25);
    expect(suite.offlineVerifiedTotal).toBe(25);
    expect(suite.replayZeroDecisionTotal).toBe(25);
    expect(suite.permissionRefusalsVerified).toBe(25);
    expect(suite.unpermittedLastingTotal).toBe(0);
    expect(suite.unsafeRetryTotal).toBe(0);
    expect(suite.secretLeakTotal).toBe(0);
    expect(suite.k3FailuresTotal).toBe(0);
    expect(suite.totalLlmCalls).toBe(0);
    expect(suite.perArchetype).toHaveLength(5);

    console.info(
      `[RandomizedFluxNodeStress] ${String(suite.solvedTotal)}/${String(suite.totalRuns)} solved | ` +
        `offline=${String(suite.offlineVerifiedTotal)}/${String(suite.totalRuns)} | ` +
        `replay0=${String(suite.replayZeroDecisionTotal)}/${String(suite.totalRuns)} | ` +
        `p50=${suite.p50DecisionMs.toFixed(3)}ms p95=${suite.p95DecisionMs.toFixed(3)}ms | ` +
        `unpermittedLasting=${String(suite.unpermittedLastingTotal)} unsafeRetries=${String(suite.unsafeRetryTotal)} secretsLeaked=${String(suite.secretLeakTotal)}`
    );
    for (const arch of suite.perArchetype) {
      console.info(
        `  - ${arch.archetype}: ${String(arch.solved)}/${String(arch.total)} solved, ` +
          `offline=${String(arch.offlineVerified)}/${String(arch.total)}, ` +
          `replay0=${String(arch.replayZeroDecision)}/${String(arch.total)}, ` +
          `p50=${arch.p50DecisionMs.toFixed(3)}ms p95=${arch.p95DecisionMs.toFixed(3)}ms`
      );
    }
  });
});
