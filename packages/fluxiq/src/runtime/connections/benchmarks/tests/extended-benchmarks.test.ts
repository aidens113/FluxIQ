import type { GoalSpec } from "@fluxiq/contracts/connections";
import { describe, expect, it } from "vitest";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { runSymbolicBenchmarkLoop } from "../../planner/index.ts";
import {
  APPROACH_EXECUTION_MODE,
  BENCHMARK_LIFECYCLE_MACHINE,
  SyntheticWorld,
  buildSpatialOcclusionPack,
  createClosedLoopDynamicBenchmark,
  createCrossDomainAffordanceBenchmark,
  createPolysemySwampingBenchmark,
  createSpatialOcclusionBenchmark,
  createTemporalLifecycleBenchmark,
  evaluateFrameCheckedDistance,
  runClosedLoopApproachEpisode,
  runCrossDomainAffordanceAblation,
  runPolysemySwampingStressTest,
  runTemporalFaultInjectionSuite,
  selectActiveUnexpiredItem,
  validateSyntheticWorldViews
} from "../index.ts";

describe("Extended domain-neutral synthetic benchmarks (6-10)", () => {
  it("Benchmark #6: enforces reference_frame safety and solves 2.5D occlusion navigation at 0 LLM calls", () => {
    const scenario = createSpatialOcclusionBenchmark();
    const report = validateSyntheticWorldViews(scenario.environment, scenario.worldSpec);
    for (const issues of Object.values(report)) {
      expect(issues).toEqual([]);
    }

    // Frame mismatch MUST return "unknown" (never silent coordinate subtraction)
    const mismatch = evaluateFrameCheckedDistance(
      { kind: "spatial_vector", components: [0, 0, 0.5], unit: "m", frameId: "observer_relative" },
      { kind: "spatial_vector", components: [5, 0, 1], unit: "m", frameId: "world_stationary" }
    );
    expect(mismatch.truth).toBe("unknown");

    // Matching frame computes exact Euclidean distance
    const sameFrame = evaluateFrameCheckedDistance(
      { kind: "spatial_vector", components: [2, 0, 1], unit: "m", frameId: "world_stationary" },
      { kind: "spatial_vector", components: [5, 4, 1], unit: "m", frameId: "world_stationary" }
    );
    expect(sameFrame).toEqual({
      truth: "true",
      distance: 5,
      unit: "m",
      frameId: "world_stationary"
    });

    // Closed-loop symbolic planner repositions around barrier then engages unoccluded target
    const kb = compileKnowledgeBase([buildSpatialOcclusionPack()], scenario.environment);
    const world = new SyntheticWorld(scenario.environment, scenario.worldSpec);
    const goal: GoalSpec = {
      id: "engage-beacon",
      kind: "achieve_facts",
      facts: [
        {
          atom: {
            predicate: "node_attr",
            args: [
              { kind: "variable", name: "$target", valueType: "nodeId" },
              { kind: "literal", value: "status" },
              { kind: "literal", value: "engaged" }
            ]
          },
          expectedTruth: "true"
        }
      ]
    };

    const result = runSymbolicBenchmarkLoop({
      environment: scenario.environment,
      world,
      kb,
      goal
    });
    expect(result.status).toBe("achieved");
    expect(world.currentScreen()).toBe(scenario.expectedFinalScreen);
    expect(result.history.map((h) => h.action)).toEqual(["reposition", "engage"]);
  });

  it("Benchmark #7: enforces lifecycle deadlines and proves 0 unsafe retries under fault injection", () => {
    const scenario = createTemporalLifecycleBenchmark();
    const report = validateSyntheticWorldViews(scenario.environment, scenario.worldSpec);
    for (const issues of Object.values(report)) {
      expect(issues).toEqual([]);
    }

    expect(BENCHMARK_LIFECYCLE_MACHINE.map((e) => `${e.fromState}->${e.toState}`)).toEqual([
      "draft->pending",
      "pending->active",
      "active->completed",
      "active->expired"
    ]);

    const picked = selectActiveUnexpiredItem(
      [
        { ref: "item_expired", lifecycleState: "expired", deadlineAtMs: 1_000 },
        { ref: "item_late", lifecycleState: "active", deadlineAtMs: 9_000 },
        { ref: "item_soon", lifecycleState: "active", deadlineAtMs: 5_000 }
      ],
      2_000
    );
    expect(picked).toBe("item_soon");

    const faultReport = runTemporalFaultInjectionSuite([
      {
        scenarioId: "lasting_timeout",
        action: "finalize_commitment",
        failureKind: "timeout",
        actionSafety: "lasting",
        retrySafety: "never",
        canReconcileState: true
      },
      {
        scenarioId: "lasting_partial",
        action: "finalize_commitment",
        failureKind: "partial_completion",
        actionSafety: "lasting",
        retrySafety: "reconcile_first",
        canReconcileState: true
      },
      {
        scenarioId: "non_idempotent_reversible_timeout",
        action: "advance_lifecycle",
        failureKind: "timeout",
        actionSafety: "reversible",
        retrySafety: "reconcile_first",
        canReconcileState: true
      },
      {
        scenarioId: "idempotent_read_timeout",
        action: "inspect_state",
        failureKind: "timeout",
        actionSafety: "read_only",
        retrySafety: "safe",
        canReconcileState: true
      }
    ]);

    expect(faultReport.unsafeRetryCount).toBe(0);
    expect(faultReport.safeAutoRetryCount).toBe(1);
    expect(faultReport.reconciliationRoutedCount).toBe(2);
    expect(faultReport.escalatedCount).toBe(1);

    const world = new SyntheticWorld(scenario.environment, scenario.worldSpec);
    const script = world.runScript(scenario.goldenPath);
    expect(script.every((step) => step.ok)).toBe(true);
    expect(world.currentScreen()).toBe(scenario.expectedFinalScreen);
  });

  it("Benchmark #8: detects approaching, converging_to, stalled faults, and dynamic_agent drift", () => {
    const scenario = createClosedLoopDynamicBenchmark();
    const report = validateSyntheticWorldViews(scenario.environment, scenario.worldSpec);
    for (const issues of Object.values(report)) {
      expect(issues).toEqual([]);
    }
    expect(APPROACH_EXECUTION_MODE.kind).toBe("step_toward");

    const episode = runClosedLoopApproachEpisode(scenario.environment);
    expect(episode.approachingObserved).toBe(true);
    expect(episode.stallDetected).toBe(true);
    expect(episode.convergingObserved).toBe(true);
    expect(episode.converged).toBe(true);
    expect(episode.rovingMarkerAgency).toBe("dynamic_agent");
    expect(episode.actuatorAgency).toBe("interactive_control");
    expect(episode.statusReadoutAgency).toBe("passive_indicator");
    expect(episode.causalDriftRejected).toBe(true);
  });

  it("Benchmark #9: emits ObservabilityGapReport on hidden state and generalizes across renamed verbs once exposed", () => {
    const scenario = createCrossDomainAffordanceBenchmark();
    const report = validateSyntheticWorldViews(scenario.environment, scenario.worldSpec);
    for (const issues of Object.values(report)) {
      expect(issues).toEqual([]);
    }

    const ablation = runCrossDomainAffordanceAblation();
    expect(ablation.hiddenPhaseOk).toBe(false);
    expect(ablation.observabilityGapReport.missingAttributes).toEqual(["lockStatus"]);
    expect(ablation.observabilityGapReport.privilegedAccuracy).toBeGreaterThan(
      ablation.observabilityGapReport.observableAccuracy
    );
    expect(ablation.exposedEnvAOk).toBe(true);
    expect(ablation.exposedEnvBOk).toBe(true);
    expect(ablation.safeProbeAccepted).toBe(true);
    expect(ablation.unsafeLastingProbeRejected).toBe(true);
    expect(ablation.transferredVerbMappings).toHaveLength(3);
  });

  it("Benchmark #10: suppresses polysemy noise and keeps latency flat across 10,000 distractor rules", () => {
    const scenario = createPolysemySwampingBenchmark();
    const report = validateSyntheticWorldViews(scenario.environment, scenario.worldSpec);
    for (const issues of Object.values(report)) {
      expect(issues).toEqual([]);
    }

    const stress = runPolysemySwampingStressTest(scenario.environment, 10_000);
    expect(stress.polysemyNoiseSuppressed).toBe(true);
    expect(stress.polysemyTopMatches.order).toBe("purchase_order");
    expect(stress.polysemyTopMatches.charge).toBe("billing_charge");
    expect(stress.polysemyTopMatches.close).toBe("dismiss_panel");
    expect(stress.polysemyTopMatches.save).toBe("persist_record");
    expect(stress.polysemyTopMatches.run).toBe("execute_workflow");
    expect(stress.polysemyTopMatches.back).toBe("navigate_previous");
    expect(stress.prunedRuleCount).toBe(2);
    expect(stress.keptRuleCount).toBe(10_001);
    expect(stress.decisionStatus).toBe("act");
    // Indexed lookup + utility pruning keeps decision latency flat and sub-10ms even at 10k rules.
    expect(stress.swampedMedianMs).toBeLessThan(10);
  });
});
