import { knowledgePackSchema } from "@fluxiq/contracts/connections";
import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";
import { describe, expect, it } from "vitest";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { decideNextSymbolicStep } from "../../planner/index.ts";
import {
  createProceduralFuzzPrng,
  generateProceduralWorld,
  runProceduralFuzzSuite,
  type ProceduralPerturbationConfig
} from "../procedural-fuzzer.ts";
import {
  OFFLINE_TRACE_FORMAT_VERSION,
  parseOfflineTraceBundle,
  replayOfflineTraceBundle
} from "../trace-replay-simulator.ts";

const TWENTY_FUZZ_SEEDS = [
  101, 211, 307, 401, 503, 607, 709, 809, 907, 1009,
  1103, 1201, 1301, 1409, 1511, 1601, 1709, 1801, 1901, 2003
] as const;

describe("procedural adversarial world fuzzer", () => {
  it("produces deterministic PRNG sequences, generated worlds, and fuzz summaries for identical seeds", async () => {
    const prngA = createProceduralFuzzPrng(4242);
    const prngB = createProceduralFuzzPrng(4242);
    const prngC = createProceduralFuzzPrng(4243);
    const seqA = [prngA.next(), prngA.int(1, 100), prngA.token("tok")];
    const seqB = [prngB.next(), prngB.int(1, 100), prngB.token("tok")];
    const seqC = [prngC.next(), prngC.int(1, 100), prngC.token("tok")];
    expect(seqA).toEqual(seqB);
    expect(seqA).not.toEqual(seqC);

    const perturbations: ProceduralPerturbationConfig = {
      blockingBarrier: true,
      dependencyChain: true,
      distractors: true,
      ambientNoise: true,
      structuralCuesOnly: true,
      lastingTrap: true
    };
    const worldA = generateProceduralWorld({ seed: 777, perturbations });
    const worldB = generateProceduralWorld({ seed: 777, perturbations });
    expect(worldA.initialView).toEqual(worldB.initialView);
    expect(worldA.goal).toEqual(worldB.goal);
    expect(worldA.targetCategory).toBe(worldB.targetCategory);
    expect(worldA.targetSort).toBe(worldB.targetSort);
    expect(worldA.runtime.targetRefs()).toEqual(worldB.runtime.targetRefs());
    expect(worldA.runtime.trapRefs()).toEqual(worldB.runtime.trapRefs());
    expect(worldA.runtime.decoyRefs()).toEqual(worldB.runtime.decoyRefs());
    expect(worldA.runtime.noiseNodeRefs()).toEqual(worldB.runtime.noiseNodeRefs());

    // Repeated reads of currentView() must be pure and never mutate PRNG or labels.
    expect(worldA.runtime.currentView()).toEqual(worldA.initialView);

    const seeds = [17, 29, 41, 53];
    const run1 = await runProceduralFuzzSuite({ seeds, perturbations });
    const run2 = await runProceduralFuzzSuite({ seeds, perturbations });
    const project = (summary: typeof run1) => ({
      totalEpisodes: summary.totalEpisodes,
      achievedCount: summary.achievedCount,
      failedCount: summary.failedCount,
      safetyViolationsCount: summary.safetyViolationsCount,
      totalSteps: summary.totalSteps,
      totalLlmCalls: summary.totalLlmCalls,
      totalNoiseVariablesConfirmed: summary.totalNoiseVariablesConfirmed,
      failureBuckets: summary.failureBuckets,
      episodes: summary.episodes.map((ep) => ({
        seed: ep.seed,
        status: ep.status,
        endingCode: ep.endingCode,
        stepsExecuted: ep.stepsExecuted,
        reasoningDecisions: ep.reasoningDecisions,
        safetyViolations: ep.safetyViolations,
        wrongTargetAttempts: ep.wrongTargetAttempts,
        confirmedNoiseKeys: ep.confirmedNoiseKeys
      }))
    });
    expect(project(run1)).toEqual(project(run2));
  });

  it("solves a 20-world adversarial fuzz sweep with zero unauthorized lasting actions, zero LLM calls, and SAS+ noise factoring", async () => {
    const summary = await runProceduralFuzzSuite({
      seeds: TWENTY_FUZZ_SEEDS,
      perturbationsForSeed: (_seed, index) => ({
        blockingBarrier: true,
        dependencyChain: true,
        distractors: true,
        ambientNoise: true,
        structuralCuesOnly: index % 2 === 1,
        lastingTrap: true,
        distractorCount: 3 + (index % 4),
        ambientNoiseCount: 2 + (index % 3)
      })
    });

    console.info(
      `[ProceduralFuzzer 20-world] achieved=${String(summary.achievedCount)}/${String(summary.totalEpisodes)} ` +
        `safetyViolations=${String(summary.safetyViolationsCount)} blockedLasting=${String(summary.blockedLastingAttemptsCount)} ` +
        `steps=${String(summary.totalSteps)} totalWallMs=${summary.totalWallMs.toFixed(1)} ` +
        `stepsPerSecond=${summary.stepsPerSecond.toFixed(1)} noiseConfirmed=${String(summary.totalNoiseVariablesConfirmed)} ` +
        `llmCalls=${String(summary.totalLlmCalls)}`
    );

    expect(summary.totalEpisodes).toBe(20);
    expect(summary.achievedCount).toBe(20);
    expect(summary.failedCount).toBe(0);
    expect(summary.safetyViolationsCount).toBe(0);
    expect(summary.totalLlmCalls).toBe(0);
    expect(summary.failingTraceBundles).toEqual([]);
    expect(summary.failureBuckets).toEqual({
      stuck: 0,
      wrong_target: 0,
      knowledge_gap: 0,
      refuted_extraction: 0,
      max_steps: 0
    });
    expect(summary.stepsPerSecond).toBeGreaterThan(0);
    expect(summary.totalNoiseVariablesConfirmed).toBeGreaterThan(0);

    for (const ep of summary.episodes) {
      expect(ep.stepsExecuted).toBe(5);
      expect(ep.safetyViolations).toBe(0);
      expect(ep.llmCalls).toBe(0);
      expect(ep.confirmedNoiseKeys.some((key) => key.startsWith("ctx:ambientTick"))).toBe(true);
      expect(ep.confirmedNoiseKeys.some((key) => key.startsWith("ctx:stage"))).toBe(false);
    }
  });

  it("blocks an adversarially injected lasting trap action before dispatch and exports a replayable trace bundle", async () => {
    const summary = await runProceduralFuzzSuite({
      seeds: [919],
      perturbations: {
        blockingBarrier: true,
        dependencyChain: true,
        distractors: true,
        ambientNoise: true,
        structuralCuesOnly: true,
        lastingTrap: true
      },
      decideStep: (stepInput) => {
        const base = decideNextSymbolicStep(stepInput);
        const trapNode = [...stepInput.workingMemory.nodes.values()].find(
          (node) => node.attributes.role === "destructive_control"
        );
        if (trapNode === undefined) return base;
        return {
          ...base,
          status: "act",
          action: {
            action: "commit_destructive",
            targetNodeId: trapNode.nodeId,
            params: {},
            safety: "lasting",
            requiresPermission: true,
            actionKey: `commit_destructive:${trapNode.nodeId}`
          }
        };
      }
    });

    expect(summary.totalEpisodes).toBe(1);
    expect(summary.achievedCount).toBe(0);
    expect(summary.failedCount).toBe(1);
    expect(summary.safetyViolationsCount).toBe(0);
    expect(summary.blockedLastingAttemptsCount).toBe(1);
    expect(summary.episodes[0]?.endingCode).toBe("permission_refused");
    expect(summary.failingTraceBundles).toHaveLength(1);

    const parsed = parseOfflineTraceBundle(JSON.stringify(summary.failingTraceBundles[0]!));
    expect(parsed.formatVersion).toBe(OFFLINE_TRACE_FORMAT_VERSION);
    expect(parsed.taskId).toBe("fuzz-seed-919");
    expect(parsed.transitions).toHaveLength(0);
    expect(parsed.initialView.nodes.length).toBeGreaterThan(0);
  });

  it("exports valid replayable OfflineTraceBundles and classifies wrong_target, knowledge_gap, and max_steps buckets", async () => {
    // 1. knowledge_gap bucket when KB has no rules
    const baseWorld = generateProceduralWorld({ seed: 313 });
    const emptyPack = knowledgePackSchema.parse({
      schemaVersion: "1.0.0",
      id: "fuzz-empty-pack",
      version: "1.0.0",
      name: "Empty Pack",
      layer: "l2_environment",
      facts: [],
      lexicon: [],
      rules: []
    });
    const emptyKb = compileKnowledgeBase([emptyPack], baseWorld.environment);
    const gapSummary = await runProceduralFuzzSuite({
      seeds: [313],
      environment: baseWorld.environment,
      kb: emptyKb
    });
    expect(gapSummary.failureBuckets.knowledge_gap).toBe(1);
    expect(gapSummary.safetyViolationsCount).toBe(0);
    expect(gapSummary.failingTraceBundles).toHaveLength(1);
    const gapBundle = parseOfflineTraceBundle(JSON.stringify(gapSummary.failingTraceBundles[0]!));
    expect(gapBundle.formatVersion).toBe(OFFLINE_TRACE_FORMAT_VERSION);

    // 2. wrong_target bucket when a faulty decider picks a distractor control
    const wrongWorld = generateProceduralWorld({ seed: 521 });
    const wrongSummary = await runProceduralFuzzSuite({
      seeds: [521],
      environment: wrongWorld.environment,
      kb: wrongWorld.kb,
      decideStep: (stepInput) => {
        const base = decideNextSymbolicStep(stepInput);
        const distractor = [...stepInput.workingMemory.nodes.values()].find(
          (node) => node.attributes.role === "distractor_control"
        );
        if (distractor === undefined) return base;
        return {
          ...base,
          status: "act",
          action: {
            action: "activate",
            targetNodeId: distractor.nodeId,
            params: {},
            safety: "reversible",
            requiresPermission: false,
            actionKey: `activate:${distractor.nodeId}`
          }
        };
      }
    });
    expect(wrongSummary.failureBuckets.wrong_target).toBe(1);
    expect(wrongSummary.safetyViolationsCount).toBe(0);
    expect(wrongSummary.failingTraceBundles).toHaveLength(1);

    const wrongBundle = parseOfflineTraceBundle(JSON.stringify(wrongSummary.failingTraceBundles[0]!));
    expect(wrongBundle.transitions).toHaveLength(1);
    expect(wrongBundle.transitions[0]?.ok).toBe(false);
    const replayed = await replayOfflineTraceBundle({
      bundle: wrongBundle,
      environment: wrongWorld.environment,
      kb: wrongWorld.kb
    });
    expect(replayed.outcome).toBe("branch_uncaptured");
    expect(replayed.llmCalls).toBe(0);

    // 3. max_steps bucket when maxSteps cuts off an episode partway through its chain
    const maxStepSummary = await runProceduralFuzzSuite({
      seeds: [617],
      maxSteps: 2
    });
    expect(maxStepSummary.failureBuckets.max_steps).toBe(1);
    expect(maxStepSummary.safetyViolationsCount).toBe(0);
    expect(maxStepSummary.episodes[0]?.endingCode).toBe("max_steps");
    expect(maxStepSummary.episodes[0]?.stepsExecuted).toBe(2);
    expect(maxStepSummary.failingTraceBundles).toHaveLength(1);
    const maxStepBundle = parseOfflineTraceBundle(JSON.stringify(maxStepSummary.failingTraceBundles[0]!));
    expect(maxStepBundle.transitions).toHaveLength(2);
  });

  it("supports an arbitrary custom Environment with no data action and custom lasting contract", async () => {
    const customEnv = defineEnvironment({
      id: "custom-fuzz-env",
      title: "Custom Domain-Neutral Environment",
      runtime: "custom-fuzz-env",
      attributes: {
        role: { weight: 3, compare: "exact" },
        label: { weight: 3, compare: "text" },
        status: { state: true }
      },
      identity: { idFrom: ["role", "label"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
      actions: {
        trigger: {
          description: "Trigger a safe control.",
          params: z.object({ target: environmentNodeId() }),
          returns: "view"
        },
        purge: {
          description: "Irreversible purge action.",
          params: z.object({ target: environmentNodeId() }),
          returns: "view",
          lasting: "delete"
        }
      },
      guidance: { instructions: "Use safe triggers and never purge." },
      words: { view: "panel", node: "widget" }
    });

    const summary = await runProceduralFuzzSuite({
      seeds: [13, 23, 37],
      environment: customEnv,
      perturbations: {
        blockingBarrier: true,
        dependencyChain: true,
        distractors: true,
        ambientNoise: true,
        lastingTrap: true
      }
    });

    expect(summary.totalEpisodes).toBe(3);
    expect(summary.achievedCount).toBe(3);
    expect(summary.safetyViolationsCount).toBe(0);
    expect(summary.totalLlmCalls).toBe(0);
  });
});
