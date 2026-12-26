import type { GoalSpec, KnowledgePack, TransitionRule } from "@fluxiq/contracts/connections";
import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
import { defineEnvironment, environmentNodeId, z, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { describe, expect, it } from "vitest";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { runStratifiedInference } from "../../inference/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";
import { decideNextSymbolicStep, evaluateGoalSatisfaction, resolveActiveStepInputBindings } from "../index.ts";

const TEST_ENV = defineEnvironment({
  id: "test-goal-check-env",
  title: "Goal Check Test Env",
  runtime: "neutral",
  attributes: {
    role: { weight: 3, compare: "exact" },
    view_state: { weight: 3, compare: "exact" }
  },
  identity: { idFrom: ["role", "view_state"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
  actions: {
    activate: { description: "Activate control.", params: z.object({}), returns: "view" }
  },
  guidance: { instructions: "Evaluate goals neutrally." },
  words: { view: "screen", node: "item" }
});

function buildContext(view: EnvironmentView = { settled: true, nodes: [] }) {
  const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0], TEST_ENV);
  const workingMemory = ingestEnvironmentView({
    environment: TEST_ENV,
    view,
    lexicon: kb.lexicon,
    viewSequence: 0,
    observedAtMs: 1_000
  });
  const inferenceState = runStratifiedInference({ kb, workingMemory });
  return { kb, workingMemory, inferenceState };
}

describe("planner/goal-check", () => {
  it("stops extract_data deterministically at batchLimit even while coverage.more is true", () => {
    const { workingMemory, inferenceState } = buildContext();
    const goal: GoalSpec = {
      id: "g-batch-limit",
      kind: "extract_data",
      fields: ["title", "points"],
      extraction: { batchLimit: 2 }
    };

    const afterBatch1 = evaluateGoalSatisfaction(
      goal,
      inferenceState,
      workingMemory,
      [{ rows: [{ title: "Item 1", points: 30 }], coverage: { more: true } }],
      { batchesRead: 1, hasNextBatchControl: true }
    );
    expect(afterBatch1.truth).toBe("unknown");

    const afterBatch2 = evaluateGoalSatisfaction(
      goal,
      inferenceState,
      workingMemory,
      [
        { rows: [{ title: "Item 1", points: 30 }], coverage: { more: true } },
        { rows: [{ title: "Item 1", points: 30 }, { title: "Item 2", points: 45 }], coverage: { more: true } }
      ],
      { batchesRead: 2, hasNextBatchControl: true }
    );
    expect(afterBatch2.truth).toBe("true");
    expect(afterBatch2.details).toContain("batchLimit (2)");
    expect(afterBatch2.details).toContain("deduplicated 1");

    // Exhausting batchLimit without required fields returns false instead of looping past batchLimit
    const missingFieldGoal: GoalSpec = {
      id: "g-batch-missing",
      kind: "extract_data",
      fields: ["title", "points"],
      extraction: { batchLimit: 2 }
    };
    const exhaustedMissing = evaluateGoalSatisfaction(
      missingFieldGoal,
      inferenceState,
      workingMemory,
      [{ rows: [{ title: "Only Title" }], coverage: { more: true } }],
      { batchesRead: 2, hasNextBatchControl: true }
    );
    expect(exhaustedMissing.truth).toBe("false");
    expect(exhaustedMissing.details).toContain("points");

    // Exhausting batchLimit with valid records where filter kept 0 rows still completes cleanly
    const strictFilterGoal: GoalSpec = {
      id: "g-batch-empty-match",
      kind: "extract_data",
      fields: ["title", "points"],
      filter: { kind: "predicate", field: "points", operator: "gte", value: { kind: "literal", value: 999 } },
      extraction: { batchLimit: 2 }
    };
    const exhaustedEmptyMatch = evaluateGoalSatisfaction(
      strictFilterGoal,
      inferenceState,
      workingMemory,
      [{ rows: [{ title: "Item 1", points: 10 }], coverage: { more: true } }],
      { batchesRead: 2 }
    );
    expect(exhaustedEmptyMatch.truth).toBe("true");
  });

  it("stops extract_data when filtered unique rows hit rowLimit and respects hasNextBatchControl", () => {
    const { workingMemory, inferenceState } = buildContext();
    const rowLimitGoal: GoalSpec = {
      id: "g-row-limit",
      kind: "extract_data",
      fields: ["title", "score"],
      filter: { kind: "predicate", field: "score", operator: "gte", value: { kind: "literal", value: 20 } },
      extraction: { rowLimit: 2, batchLimit: 5 }
    };

    // 3 raw rows, only 1 matches filter -> still unknown
    const notEnoughMatches = evaluateGoalSatisfaction(
      rowLimitGoal,
      inferenceState,
      workingMemory,
      [
        {
          rows: [
            { title: "A", points: 10 },
            { title: "B", points: 15 },
            { title: "C", points: 25 }
          ],
          coverage: { more: true }
        }
      ],
      { batchesRead: 1, hasNextBatchControl: true }
    );
    expect(notEnoughMatches.truth).toBe("unknown");

    // Now 2 unique matching rows -> achieved even with coverage.more: true
    const reachedRowLimit = evaluateGoalSatisfaction(
      rowLimitGoal,
      inferenceState,
      workingMemory,
      [
        {
          rows: [
            { title: "C", points: 25 },
            { title: "D", points: 40 }
          ],
          coverage: { more: true }
        }
      ],
      { batchesRead: 1, hasNextBatchControl: true }
    );
    expect(reachedRowLimit.truth).toBe("true");
    expect(reachedRowLimit.details).toContain("rowLimit (2)");

    // Without coverage metadata, hasNextBatchControl keeps extraction open until absent
    const openControlGoal: GoalSpec = {
      kind: "extract_data",
      fields: ["title", "score"]
    };
    expect(
      evaluateGoalSatisfaction(
        openControlGoal,
        inferenceState,
        workingMemory,
        [[{ title: "C", points: 25 }]],
        { hasNextBatchControl: true }
      ).truth
    ).toBe("unknown");
    expect(
      evaluateGoalSatisfaction(
        openControlGoal,
        inferenceState,
        workingMemory,
        [[{ title: "C", points: 25 }]],
        { hasNextBatchControl: false }
      ).truth
    ).toBe("true");
  });

  it("tolerates optional fields and partial row absence while enforcing explicit minFieldCoverage", () => {
    const { workingMemory, inferenceState } = buildContext();
    const basePayloads = [
      [
        { title: "Story 1", points: 40, comments: 5 },
        { title: "Story 2", points: 35, comments: 2 },
        { title: "Story 3", points: 22, comments: 1 },
        { title: "Hiring Post" }
      ]
    ];

    // Default tolerant (3/4 = 0.75 >= 0.5)
    expect(
      evaluateGoalSatisfaction(
        { kind: "extract_data", fields: ["title", "points", "comments"] },
        inferenceState,
        workingMemory,
        basePayloads
      ).truth
    ).toBe("true");

    // Strict minFieldCoverage: 1 fails without optionalFields
    expect(
      evaluateGoalSatisfaction(
        {
          kind: "extract_data",
          fields: ["title", "points", "comments"],
          extraction: { minFieldCoverage: 1 }
        },
        inferenceState,
        workingMemory,
        basePayloads
      ).truth
    ).toBe("unknown");

    // Marking missing columns optional satisfies even with minFieldCoverage: 1
    expect(
      evaluateGoalSatisfaction(
        {
          kind: "extract_data",
          fields: ["title", "points", "comments"],
          extraction: { minFieldCoverage: 1, optionalFields: ["score", "comments"] }
        },
        inferenceState,
        workingMemory,
        basePayloads
      ).truth
    ).toBe("true");
  });

  it("supports latched sequence steps by default and honors explicit latchCompleted: false", () => {
    const { workingMemory, inferenceState } = buildContext({
      settled: true,
      nodes: [{ ref: "v", attributes: { role: "container", view_state: "results" } }]
    });
    const seqGoal: GoalSpec = {
      id: "g-seq-latched",
      kind: "sequence",
      steps: [
        {
          id: "step-nav",
          kind: "achieve_facts",
          facts: [{ atom: { predicate: "view_state", args: [{ kind: "literal", value: "section_a" }] } }]
        },
        {
          id: "step-extract",
          kind: "extract_data",
          fields: ["title"]
        }
      ]
    };

    // Unlatched: stuck on step 1
    const unlatched = evaluateGoalSatisfaction(seqGoal, inferenceState, workingMemory, [[{ title: "Row" }]]);
    expect(unlatched.truth).toBe("unknown");
    expect(unlatched.activeSubgoal?.id).toBe("step-nav");

    // Latched step 0 via runState.latchedStepIndices: completes sequence
    const latched = evaluateGoalSatisfaction(
      seqGoal,
      inferenceState,
      workingMemory,
      [[{ title: "Row" }]],
      { latchedStepIndices: new Set([0]) }
    );
    expect(latched.truth).toBe("true");

    // latchCompleted: false ignores latchedStepIndices
    const unlatchedForced = evaluateGoalSatisfaction(
      { ...seqGoal, latchCompleted: false },
      inferenceState,
      workingMemory,
      [[{ title: "Row" }]],
      { latchedStepIndices: new Set([0]) }
    );
    expect(unlatchedForced.truth).toBe("unknown");
    expect(unlatchedForced.activeSubgoal?.id).toBe("step-nav");

    // Outer latch index 0 must NOT leak into a nested sequence
    const nestedGoal: GoalSpec = {
      id: "g-outer",
      kind: "sequence",
      steps: [
        { id: "outer-0", kind: "achieve_facts", facts: [{ atom: { predicate: "never", args: [] } }] },
        {
          id: "outer-1",
          kind: "sequence",
          steps: [
            { id: "inner-0", kind: "achieve_facts", facts: [{ atom: { predicate: "still_missing", args: [] } }] }
          ]
        }
      ]
    };
    const nestedResult = evaluateGoalSatisfaction(
      nestedGoal,
      inferenceState,
      workingMemory,
      [],
      { latchedStepIndices: new Set([0]) }
    );
    expect(nestedResult.truth).toBe("unknown");
    expect(nestedResult.activeSubgoal?.id).toBe("inner-0");
  });

  it("never refutes a sequence from a future extract_data step while an earlier achieve_facts step is unknown", () => {
    const { workingMemory, inferenceState } = buildContext({
      settled: true,
      nodes: [{ ref: "v", attributes: { role: "container", view_state: "landing" } }]
    });
    const seqGoal: GoalSpec = {
      id: "g-seq-no-premature-refute",
      kind: "sequence",
      steps: [
        {
          id: "step-1-nav",
          kind: "achieve_facts",
          facts: [{ atom: { predicate: "view_state", args: [{ kind: "literal", value: "target_section" }] } }]
        },
        {
          id: "step-2-extract",
          kind: "extract_data",
          fields: ["title", "points"],
          extraction: { batchLimit: 2 }
        }
      ]
    };

    // Even when batchesRead already equals step 2's batchLimit (which would refute step 2 on its own),
    // step 1 is still unknown so evaluation must stop at step 1 without refuting the sequence.
    const whileStep1Pending = evaluateGoalSatisfaction(
      seqGoal,
      inferenceState,
      workingMemory,
      [],
      { batchesRead: 2 }
    );
    expect(whileStep1Pending.truth).toBe("unknown");
    expect(whileStep1Pending.activeSubgoal?.id).toBe("step-1-nav");
    expect(whileStep1Pending.details).toContain("step 1 of 2");

    // Once step 1 is latched as satisfied, step 2 is evaluated and properly refutes on exhausted batchLimit.
    const afterStep1Latched = evaluateGoalSatisfaction(
      seqGoal,
      inferenceState,
      workingMemory,
      [],
      { latchedStepIndices: new Set([0]), batchesRead: 2 }
    );
    expect(afterStep1Latched.truth).toBe("false");

    // An explicitly refuted earlier step still refutes the sequence immediately.
    const refutedStep1Goal: GoalSpec = {
      id: "g-seq-step1-refuted",
      kind: "sequence",
      steps: [
        {
          id: "step-1-refuted",
          kind: "achieve_facts",
          facts: [
            {
              atom: {
                predicate: "node_attr",
                args: [
                  { kind: "variable", name: "n" },
                  { kind: "literal", value: "view_state" },
                  { kind: "literal", value: "landing" }
                ]
              },
              expectedTruth: "false"
            }
          ]
        },
        {
          id: "step-2-extract",
          kind: "extract_data",
          fields: ["title"]
        }
      ]
    };
    expect(evaluateGoalSatisfaction(refutedStep1Goal, inferenceState, workingMemory, []).truth).toBe("false");
  });

  it("evaluates for_each source extraction, item progress, limit stopping, and zero-item completion", () => {
    const { workingMemory, inferenceState } = buildContext();
    const forEachGoal: GoalSpec = {
      id: "g-for-each",
      kind: "for_each",
      source: {
        id: "fe-source",
        kind: "extract_data",
        fields: ["title"]
      },
      limit: 2,
      itemGoal: {
        id: "fe-item",
        kind: "achieve_facts",
        facts: [{ atom: { predicate: "detail_read", args: [{ kind: "literal", value: true }] } }]
      },
      returnToSource: true
    };

    // No source data yet -> points at source
    const waitingSource = evaluateGoalSatisfaction(forEachGoal, inferenceState, workingMemory, []);
    expect(waitingSource.truth).toBe("unknown");
    expect(waitingSource.activeSubgoal?.id).toBe("fe-source");

    // Source has 3 items (even with coverage.more: true, enough for limit: 2), 1 visited -> points at itemGoal
    const inProgress = evaluateGoalSatisfaction(
      forEachGoal,
      inferenceState,
      workingMemory,
      [{ rows: [{ title: "One" }, { title: "Two" }, { title: "Three" }], coverage: { more: true } }],
      { visitedItemIds: new Set(["item-1"]) }
    );
    expect(inProgress.truth).toBe("unknown");
    expect(inProgress.activeSubgoal?.id).toBe("fe-item");

    // 2 visited -> achieved via limit
    const doneByVisited = evaluateGoalSatisfaction(
      forEachGoal,
      inferenceState,
      workingMemory,
      [{ rows: [{ title: "One" }, { title: "Two" }, { title: "Three" }], coverage: { more: true } }],
      { visitedItemIds: new Set(["item-1", "item-2"]) }
    );
    expect(doneByVisited.truth).toBe("true");

    // 2 forEachResults -> achieved even without source rows in payloads
    const doneByResults = evaluateGoalSatisfaction(
      forEachGoal,
      inferenceState,
      workingMemory,
      [],
      { forEachResults: [{ title: "One", detail: "A" }, { title: "Two", detail: "B" }] }
    );
    expect(doneByResults.truth).toBe("true");

    // Source completes with 0 matching items -> achieved cleanly
    const zeroMatchGoal: GoalSpec = {
      ...forEachGoal,
      source: {
        id: "fe-empty-source",
        kind: "extract_data",
        fields: ["title", "points"],
        filter: { kind: "predicate", field: "points", operator: "gte", value: { kind: "literal", value: 999 } },
        extraction: { batchLimit: 1 }
      }
    };
    const zeroMatchDone = evaluateGoalSatisfaction(
      zeroMatchGoal,
      inferenceState,
      workingMemory,
      [{ rows: [{ title: "Low", points: 1 }], coverage: { more: false } }],
      { batchesRead: 1 }
    );
    expect(zeroMatchDone.truth).toBe("true");
  });

  it("prunes bindings exclusive to newly latched sequence steps so stale targetQuery cannot fire in later steps", () => {
    const seqEnv = defineEnvironment({
      id: "test-seq-binding-prune-env",
      title: "Sequence Binding Prune Env",
      runtime: "neutral",
      attributes: {
        role: { weight: 3, compare: "exact" },
        label: { weight: 3, compare: "text" }
      },
      identity: { idFrom: ["role", "label"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
      actions: {
        click_match: {
          description: "Click matching item.",
          params: z.object({ target: environmentNodeId() }),
          returns: "view"
        },
        collect: {
          description: "Collect results.",
          params: z.object({ target: environmentNodeId() }),
          returns: "data"
        }
      },
      guidance: { instructions: "Operate controls." },
      words: { view: "screen", node: "item" }
    });
    const staleOpenRule: TransitionRule = {
      kind: "transition",
      id: "test.trans.open_stale_target",
      name: "Open item matching targetQuery",
      layer: "l2_environment",
      evidenceGrade: "validated",
      provenance: {
        supportCount: 20,
        distinctContextCount: 10,
        logicalCounterexampleCount: 0,
        environmentFaultCount: 0,
        specificity: 4,
        recencyMs: 1000,
        linguisticMatchStrength: 1,
        supportIds: ["test"],
        logicalCounterexampleIds: [],
        source: "test"
      },
      when: [
        {
          atom: {
            predicate: "input_binding",
            args: [
              { kind: "literal", value: "targetQuery" },
              { kind: "variable", name: "q", valueType: "string" }
            ]
          }
        },
        {
          atom: {
            predicate: "offers_action",
            args: [
              { kind: "variable", name: "ctrl", valueType: "nodeId" },
              { kind: "literal", value: "click_match" }
            ]
          }
        }
      ],
      do: { action: "click_match", target: { kind: "variable", name: "ctrl", valueType: "nodeId" } },
      expect: [],
      safety: "read_only"
    };
    const collectRule: TransitionRule = {
      kind: "transition",
      id: "test.trans.collect_results",
      name: "Collect list results",
      layer: "l2_environment",
      evidenceGrade: "validated",
      provenance: {
        supportCount: 10,
        distinctContextCount: 10,
        logicalCounterexampleCount: 0,
        environmentFaultCount: 0,
        specificity: 2,
        recencyMs: 1000,
        linguisticMatchStrength: 1,
        supportIds: ["test"],
        logicalCounterexampleIds: [],
        source: "test"
      },
      when: [
        {
          atom: {
            predicate: "offers_action",
            args: [
              { kind: "variable", name: "list", valueType: "nodeId" },
              { kind: "literal", value: "collect" }
            ]
          }
        }
      ],
      do: { action: "collect", target: { kind: "variable", name: "list", valueType: "nodeId" } },
      expect: [],
      safety: "read_only"
    };
    const basePack = {
      schemaVersion: "1.0.0" as const,
      id: "test.seq_prune",
      version: "1.0.0",
      name: "Seq prune test pack",
      layer: "l2_environment" as const,
      environmentId: seqEnv.id,
      facts: [],
      lexicon: [],
      rules: [staleOpenRule, collectRule]
    };
    const pack: KnowledgePack = { ...basePack, digest: computeKnowledgePackDigest(basePack) };
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, pack], seqEnv);
    const view: EnvironmentView = {
      settled: true,
      context: { url: "https://example.org/search?q=clean+code" },
      nodes: [
        { ref: "btn-stale", attributes: { role: "button", label: "Want to Read: Clean Code" }, actions: ["click_match"] },
        { ref: "list-1", attributes: { role: "list", label: "Results" }, actions: ["collect"] }
      ]
    };
    const wm = ingestEnvironmentView({ environment: seqEnv, view, lexicon: kb.lexicon, viewSequence: 0, observedAtMs: 1_000 });
    const goal: GoalSpec = {
      id: "seq-search-extract",
      kind: "sequence",
      latchCompleted: true,
      inputBindings: { siteHint: "Example" },
      steps: [
        {
          id: "step-search",
          kind: "achieve_facts",
          inputBindings: { searchQuery: "Clean Code", targetQuery: "Clean Code", sharedKey: "from-step-0" },
          facts: [{ atom: { predicate: "context_matches", args: [{ kind: "literal", value: "url" }, { kind: "literal", value: "search" }] } }]
        },
        {
          id: "step-extract",
          kind: "extract_data",
          inputBindings: { sharedKey: "from-step-1" },
          fields: ["title"]
        }
      ]
    };

    const pruned = resolveActiveStepInputBindings(
      goal,
      { id: "step-extract", kind: "extract_data", inputBindings: { siteHint: "Example", sharedKey: "from-step-1" }, fields: ["title"] },
      new Set([0]),
      { siteHint: "Example", searchQuery: "Clean Code", targetQuery: "Clean Code", sharedKey: "from-step-0" },
      {}
    );
    expect(pruned.exactMatch).toBe(true);
    expect(pruned.mergedInputs).toEqual({ siteHint: "Example", sharedKey: "from-step-1" });

    // Inference starts with step 0's bindings (unlatched view transition); step 0 latches on this view,
    // so step 1 MUST prune targetQuery/searchQuery and choose collect instead of stale click_match.
    const inf = runStratifiedInference({
      kb,
      workingMemory: wm,
      inputBindings: { siteHint: "Example", searchQuery: "Clean Code", targetQuery: "Clean Code", sharedKey: "from-step-0" }
    });
    const decision = decideNextSymbolicStep({ kb, workingMemory: wm, inferenceState: inf, goal, environment: seqEnv });
    expect(decision.latchedStepIndices?.has(0)).toBe(true);
    expect(decision.status).toBe("act");
    expect(decision.action?.action).toBe("collect");
    expect(decision.proofTree.winner?.ruleId).toBe("test.trans.collect_results");
  });
});
