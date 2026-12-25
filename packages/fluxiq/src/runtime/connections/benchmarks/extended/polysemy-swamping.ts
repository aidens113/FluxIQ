import {
  knowledgePackSchema,
  type ConceptLexiconEntry,
  type GoalSpec,
  type MethodRule
} from "@fluxiq/contracts/connections";
import {
  defineEnvironment,
  environmentNodeId,
  z,
  type Environment,
  type EnvironmentAction,
  type EnvironmentNodeAttributes,
  type EnvironmentNodeIdentity
} from "@fluxiq/contracts/environment-nodes";
import { createChunkUtilityTracker, pruneDominatedChunks } from "../../chunking/index.ts";
import { matchLexicon } from "../../grounding/index.ts";
import { runStratifiedInference } from "../../inference/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { decideNextSymbolicStep } from "../../planner/index.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";
import type { SyntheticBenchmarkScenario } from "../simulator.ts";

const swampingAttributes = {
  role: { weight: 3, compare: "exact" },
  label: { weight: 3, compare: "text" },
  status: { state: true }
} satisfies EnvironmentNodeAttributes;

const swampingIdentity = {
  idFrom: ["role", "label"],
  sameNodeAt: 0.7,
  ambiguousWithin: 0.1
} satisfies EnvironmentNodeIdentity;

const swampingActions = {
  dispatch_step: {
    description: "Dispatch an indexed symbolic step under high rule count.",
    params: z.object({ target: environmentNodeId() }),
    returns: "view"
  }
} satisfies Record<string, EnvironmentAction>;

export type PolysemySwampingActions = typeof swampingActions;

const POLYSEMOUS_WORDS = ["order", "charge", "close", "save", "run", "back"] as const;

/** Builds a polysemy lexicon pairing curated workflow senses against noisy generic dictionary synsets. */
export function buildPolysemyStressLexicon(): readonly ConceptLexiconEntry[] {
  const entries: ConceptLexiconEntry[] = [
    // Curated workflow senses
    {
      id: "curated.order.purchase",
      concept: "purchase_order",
      surfaceForms: ["order"],
      polarity: "positive",
      partOfSpeech: "noun",
      layer: "l2_environment",
      evidenceGrade: "validated",
      source: "curated_workflow_pack"
    },
    {
      id: "curated.charge.billing",
      concept: "billing_charge",
      surfaceForms: ["charge"],
      polarity: "positive",
      partOfSpeech: "verb",
      layer: "l2_environment",
      evidenceGrade: "validated",
      source: "curated_workflow_pack"
    },
    {
      id: "curated.close.dismiss",
      concept: "dismiss_panel",
      surfaceForms: ["close"],
      polarity: "positive",
      partOfSpeech: "verb",
      layer: "l2_environment",
      evidenceGrade: "validated",
      source: "curated_workflow_pack"
    },
    {
      id: "curated.save.persist",
      concept: "persist_record",
      surfaceForms: ["save"],
      polarity: "positive",
      partOfSpeech: "verb",
      layer: "l2_environment",
      evidenceGrade: "validated",
      source: "curated_workflow_pack"
    },
    {
      id: "curated.run.execute",
      concept: "execute_workflow",
      surfaceForms: ["run"],
      polarity: "positive",
      partOfSpeech: "verb",
      layer: "l2_environment",
      evidenceGrade: "validated",
      source: "curated_workflow_pack"
    },
    {
      id: "curated.back.return",
      concept: "navigate_previous",
      surfaceForms: ["back"],
      polarity: "positive",
      partOfSpeech: "verb",
      layer: "l2_environment",
      evidenceGrade: "validated",
      source: "curated_workflow_pack"
    }
  ];

  // Add 4 noisy generic WordNet-style synsets per polysemous term.
  for (const word of POLYSEMOUS_WORDS) {
    for (let senseIdx = 1; senseIdx <= 4; senseIdx += 1) {
      entries.push({
        id: `wn.${word}.n.${String(senseIdx).padStart(2, "0")}`,
        concept: `wn_${word}_sense_${String(senseIdx)}`,
        surfaceForms: [word],
        polarity: "positive",
        partOfSpeech: senseIdx % 2 === 0 ? "noun" : "adjective",
        layer: "l1_global",
        evidenceGrade: "linguistic_hypothesis",
        source: "oewn"
      });
    }
  }

  return entries;
}

function makeMethodRule(id: string, goalPredicate: string, extraGuards: number): MethodRule {
  const when = [
    {
      atom: {
        predicate: "offers_action",
        args: [
          { kind: "variable" as const, name: "$target", valueType: "nodeId" },
          { kind: "literal" as const, value: "dispatch_step" }
        ]
      },
      expectedTruth: "true" as const
    }
  ];
  for (let i = 0; i < extraGuards; i += 1) {
    when.push({
      atom: {
        predicate: "node_attr",
        args: [
          { kind: "variable", name: "$target", valueType: "nodeId" },
          { kind: "literal", value: "status" },
          { kind: "literal", value: `ready_${String(i)}` }
        ]
      },
      expectedTruth: "true"
    });
  }

  return {
    kind: "method",
    id,
    layer: "l2_5_workspace",
    evidenceGrade: "validated",
    provenance: {
      supportCount: 2,
      distinctContextCount: 2,
      logicalCounterexampleCount: 0,
      environmentFaultCount: 0,
      specificity: when.length,
      recencyMs: 1_000,
      linguisticMatchStrength: 1,
      supportIds: [id],
      logicalCounterexampleIds: [],
      source: "benchmark.swamping"
    },
    goal: { predicate: goalPredicate, args: [{ kind: "literal", value: "done" }] },
    when,
    steps: [
      {
        kind: "action",
        action: {
          action: "dispatch_step",
          target: { kind: "variable", name: "$target", valueType: "nodeId" }
        }
      }
    ],
    verify: [
      {
        atom: { predicate: goalPredicate, args: [{ kind: "literal", value: "done" }] },
        expectedTruth: "true"
      }
    ],
    lineage: {
      derivedFromRules: [],
      derivedFromObservationIds: [],
      createdAtMs: 1_000
    },
    enabled: true
  };
}

/** Result of running Benchmark #10 polysemy + 10,000 distractor-rule swamping stress test. */
export type PolysemySwampingResult = {
  readonly distractorRuleCount: number;
  readonly prunedRuleCount: number;
  readonly keptRuleCount: number;
  readonly baselineMedianMs: number;
  readonly swampedMedianMs: number;
  readonly polysemyTopMatches: Readonly<Record<string, string>>;
  readonly polysemyNoiseSuppressed: boolean;
  readonly decisionStatus: string;
};

/**
 * Runs Benchmark #10: tests WSD precision across polysemous interface terms AND measures indexed
 * retrieval + utility pruning across 10,000 distractor chunks to verify flat decision latency.
 */
export function runPolysemySwampingStressTest(
  environment: Environment<PolysemySwampingActions>,
  distractorCount = 10_000
): PolysemySwampingResult {
  const lexicon = buildPolysemyStressLexicon();

  // 1. Verify WSD picks curated domain senses and suppresses generic synsets.
  const checks: Array<{ readonly text: string; readonly role: string; readonly action: string; readonly expected: string }> = [
    { text: "order", role: "card", action: "dispatch_step", expected: "purchase_order" },
    { text: "charge", role: "control", action: "charge", expected: "billing_charge" },
    { text: "close", role: "control", action: "close", expected: "dismiss_panel" },
    { text: "save", role: "control", action: "save", expected: "persist_record" },
    { text: "run", role: "control", action: "run", expected: "execute_workflow" },
    { text: "back", role: "control", action: "back", expected: "navigate_previous" }
  ];

  const polysemyTopMatches: Record<string, string> = {};
  let noiseSuppressed = true;
  for (const check of checks) {
    const matches = matchLexicon(check.text, lexicon, {
      role: check.role,
      offeredActions: [check.action],
      maxSensesPerSpan: 1
    });
    const top = matches[0];
    polysemyTopMatches[check.text] = top?.concept ?? "none";
    if (top?.concept !== check.expected || matches.length !== 1) {
      noiseSuppressed = false;
    }
  }

  // 2. Build optimal chunk, dominated/zero-utility chunks, and 10,000 distractor chunks.
  const optimalChunk = makeMethodRule("chunk.optimal", "target_complete", 0);
  const dominatedChunk = makeMethodRule("chunk.dominated", "target_complete", 2);
  const zeroUtilChunk = makeMethodRule("chunk.zero_utility", "target_complete", 0);

  const tracker = createChunkUtilityTracker();
  tracker.record({ chunkId: optimalChunk.id, succeeded: true, savedEvaluations: 5, matchCostScore: 1 });
  tracker.record({ chunkId: dominatedChunk.id, succeeded: true, savedEvaluations: 2, matchCostScore: 4 });
  tracker.record({ chunkId: zeroUtilChunk.id, succeeded: false, savedEvaluations: 0, matchCostScore: 3 });

  const allChunks: MethodRule[] = [optimalChunk, dominatedChunk, zeroUtilChunk];
  for (let i = 0; i < distractorCount; i += 1) {
    const distractor = makeMethodRule(`chunk.distractor.${String(i)}`, `distractor_goal_${String(i)}`, 0);
    allChunks.push(distractor);
  }

  const pruneResult = pruneDominatedChunks({
    chunks: allChunks,
    metrics: tracker.snapshot(),
    minFiresForZeroUtilityPrune: 1
  });

  const activeGoal: GoalSpec = {
    id: "swamp-goal",
    kind: "achieve_facts",
    facts: [
      {
        atom: { predicate: "target_complete", args: [{ kind: "literal", value: "done" }] },
        expectedTruth: "true"
      }
    ]
  };

  const view = {
    settled: true,
    context: { screen: "swamp_view" },
    nodes: [
      {
        ref: "ctrl_target",
        attributes: { role: "control", label: "Dispatch Step", status: "ready" },
        actions: ["dispatch_step"]
      }
    ]
  };

  const wm = ingestEnvironmentView({ environment, view, viewSequence: 0, observedAtMs: 0 });

  const baselineKb = compileKnowledgeBase(
    [
      knowledgePackSchema.parse({
        schemaVersion: "1.0.0",
        id: "bench10.baseline",
        version: "1.0.0",
        name: "Swamping Baseline Pack",
        layer: "l2_5_workspace",
        facts: [],
        lexicon: [],
        rules: [optimalChunk]
      })
    ],
    environment
  );
  const swampedKb = compileKnowledgeBase(
    [
      knowledgePackSchema.parse({
        schemaVersion: "1.0.0",
        id: "bench10.swamped",
        version: "1.0.0",
        name: "Swamping Pruned Pack",
        layer: "l2_5_workspace",
        facts: [],
        lexicon: [],
        rules: pruneResult.kept
      })
    ],
    environment
  );

  const measureMedian = (kb: typeof baselineKb, runs: number): { median: number; status: string } => {
    const inf = runStratifiedInference({ kb, workingMemory: wm });
    const timings: number[] = [];
    let lastStatus = "unknown";
    for (let i = 0; i < runs; i += 1) {
      const start = performance.now();
      const decision = decideNextSymbolicStep({
        kb,
        workingMemory: wm,
        inferenceState: inf,
        goal: activeGoal,
        history: [],
        dataReturned: [],
        nowMs: 1_000,
        environment
      });
      timings.push(performance.now() - start);
      lastStatus = decision.status;
    }
    timings.sort((a, b) => a - b);
    const mid = Math.floor(timings.length / 2);
    return { median: timings[mid] ?? 0, status: lastStatus };
  };

  const baseline = measureMedian(baselineKb, 15);
  const swamped = measureMedian(swampedKb, 15);

  return {
    distractorRuleCount: distractorCount,
    prunedRuleCount: pruneResult.pruned.length,
    keptRuleCount: pruneResult.kept.length,
    baselineMedianMs: baseline.median,
    swampedMedianMs: swamped.median,
    polysemyTopMatches,
    polysemyNoiseSuppressed: noiseSuppressed,
    decisionStatus: swamped.status
  };
}

/** Benchmark #10 scenario definition for polysemy + 10,000 distractor rule stress testing. */
export function createPolysemySwampingBenchmark(): SyntheticBenchmarkScenario<PolysemySwampingActions> {
  const environment = defineEnvironment({
    id: "synthetic-polysemy-swamping",
    title: "Polysemy & Soar Swamping Stress Benchmark",
    runtime: "synthetic-polysemy-swamping",
    attributes: swampingAttributes,
    identity: swampingIdentity,
    actions: swampingActions,
    guidance: { instructions: "Select the highest-utility non-dominated chunk without noise drift." },
    words: { view: "panel", node: "item" }
  });

  return {
    id: "polysemy-swamping-stress",
    title: "Full-Scale Polysemy & Soar Swamping Stress Test",
    description:
      "Validates WSD gating over polysemous terms and utility pruning plus indexed retrieval across 10,000 distractor chunks.",
    environment,
    worldSpec: {
      start: "swamp_view",
      screens: {
        swamp_view: {
          settled: true,
          context: { screen: "swamp_view" },
          nodes: [
            {
              ref: "ctrl_target",
              attributes: { role: "control", label: "Dispatch Step", status: "ready" },
              actions: ["dispatch_step"]
            }
          ]
        },
        done_view: {
          settled: true,
          context: { screen: "done_view" },
          nodes: [
            {
              ref: "ctrl_done",
              attributes: { role: "indicator", label: "Completed", status: "done" }
            }
          ]
        }
      },
      transitions: [
        { from: "swamp_view", action: "dispatch_step", targetRef: "ctrl_target", to: "done_view" }
      ]
    },
    goldenPath: [{ action: "dispatch_step", params: { target: "ctrl_target" } }],
    expectedFinalScreen: "done_view"
  };
}
