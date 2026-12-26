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

  it("satisfies for_each.itemGoal immediately from view-summary-record despite unread secondary lists", () => {
    const detailEnv = defineEnvironment({
      id: "test-detail-env", title: "Detail Env", runtime: "neutral",
      attributes: { role: { weight: 3, compare: "exact" }, kind: { weight: 2, compare: "exact" }, label: { weight: 4, compare: "text" }, text: { weight: 2, compare: "text" }, href: { weight: 2, compare: "exact" } },
      identity: { idFrom: ["role", "label"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
      actions: {
        activate: { description: "Activate.", params: z.object({ target: environmentNodeId() }), returns: "view", explorable: true },
        read_list: { description: "Read list.", params: z.object({ target: environmentNodeId() }), returns: "data", reads: ["label", "text", "href"], explorable: true, repeatable: true }
      },
      guidance: { instructions: "Inspect detail view." }, words: { view: "screen", node: "item" }
    });
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0], detailEnv);
    const wm = ingestEnvironmentView({
      environment: detailEnv, lexicon: kb.lexicon, viewSequence: 0, observedAtMs: 1_000,
      view: {
        settled: true, context: { url: "https://example.org/items/alpha-unit" },
        nodes: [
          { ref: "h1", attributes: { role: "heading", kind: "h1", text: "Alpha Reference Unit" } },
          { ref: "mfr", attributes: { role: "text", kind: "li", text: "Brand: Northstar Audio" } },
          { ref: "pr", attributes: { role: "text", kind: "text", text: "1 290,00 €" } },
          { ref: "sp", attributes: { role: "text", kind: "paragraph", text: "Balanced discrete converter with dual reference clocks and linear supply." } },
          { ref: "related", attributes: { role: "list", label: "Related items" }, actions: ["read_list"] }
        ]
      }
    });
    const inf = runStratifiedInference({ kb, workingMemory: wm });
    const itemGoal: GoalSpec = { id: "extract-item-detail", kind: "extract_data", fields: ["model", "brand", "price", "specs", "url"] };

    // Regular extract_data still defers while a data-returning action is unread.
    const deferred = evaluateGoalSatisfaction(itemGoal, inf, wm, [], { batchesRead: 0, hasDataExtractionAction: true, hasUnreadListOnCurrentView: true });
    expect(deferred.truth).toBe("unknown");
    expect(deferred.details).toContain("deferred");

    // Inside for_each.itemGoal, satisfies immediately in 0 read_list calls despite unread list and pager.
    const satisfied = evaluateGoalSatisfaction(itemGoal, inf, wm, [], { isForEachItemGoal: true, batchesRead: 0, hasDataExtractionAction: true, hasUnreadListOnCurrentView: true, hasNextBatchControl: true });
    expect(satisfied.truth).toBe("true");
    expect(satisfied.details).toContain("detail view summary");

    // batchLimit, rowLimit, unmet filter, and missing required field all preserve deferral.
    expect(evaluateGoalSatisfaction({ ...itemGoal, extraction: { batchLimit: 2 } }, inf, wm, [], { isForEachItemGoal: true, batchesRead: 0, hasDataExtractionAction: true }).truth).toBe("unknown");
    expect(evaluateGoalSatisfaction({ ...itemGoal, extraction: { rowLimit: 3 } }, inf, wm, [], { isForEachItemGoal: true, batchesRead: 0, hasDataExtractionAction: true }).truth).toBe("unknown");
    expect(evaluateGoalSatisfaction({ ...itemGoal, filter: { kind: "predicate", field: "brand", operator: "eq", value: { kind: "literal", value: "Other Maker" } } }, inf, wm, [], { isForEachItemGoal: true, batchesRead: 0, hasDataExtractionAction: true }).truth).toBe("unknown");
    const missingPlatform = evaluateGoalSatisfaction({ id: "missing-p", kind: "extract_data", fields: ["title", "price", "platform", "url"] }, inf, wm, [], { isForEachItemGoal: true, batchesRead: 0, hasDataExtractionAction: true });
    expect(missingPlatform.truth).toBe("unknown");
    expect(missingPlatform.details).toContain("deferred");

    // Nested for_each.source strips isForEachItemGoal so list views never shortcut as a single detail item.
    const nested = evaluateGoalSatisfaction({ id: "nested-fe", kind: "for_each", source: { id: "nested-src", kind: "extract_data", fields: itemGoal.fields }, itemGoal: { id: "ni", kind: "extract_data", fields: ["model"] } }, inf, wm, [], { isForEachItemGoal: true, batchesRead: 0, hasDataExtractionAction: true });
    expect(nested.truth).toBe("unknown");
    expect(nested.activeSubgoal?.id).toBe("nested-src");
  });

  it("completes multi-item sequence -> for_each via immediate detail summary extraction and return-to-source", () => {
    const drillEnv = defineEnvironment({
      id: "test-foreach-detail-drill-env", title: "For-Each Drill Env", runtime: "neutral",
      attributes: { role: { weight: 3, compare: "exact" }, kind: { weight: 2, compare: "exact" }, label: { weight: 4, compare: "text" }, text: { weight: 2, compare: "text" }, href: { weight: 2, compare: "exact" } },
      identity: { idFrom: ["role", "label"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
      actions: {
        activate: { description: "Activate.", params: z.object({ target: environmentNodeId() }), returns: "view", explorable: true },
        read_list: { description: "Read list.", params: z.object({ target: environmentNodeId() }), returns: "data", reads: ["label", "text", "href"], explorable: true, repeatable: true }
      },
      guidance: { instructions: "Drill into items." }, words: { view: "screen", node: "item" }
    });
    const prov = { supportCount: 10, distinctContextCount: 5, logicalCounterexampleCount: 0, environmentFaultCount: 0, specificity: 3, recencyMs: 1_000, linguisticMatchStrength: 1, supportIds: ["test"], logicalCounterexampleIds: [], source: "test" };
    const mkRule = (id: string, when: TransitionRule["when"], action: string, target: string, supportCount = 10): TransitionRule => ({
      kind: "transition", id, name: id, layer: "l2_environment", evidenceGrade: "validated", provenance: { ...prov, supportCount },
      when, do: { action, target: { kind: "variable", name: target, valueType: "nodeId" } }, expect: [], safety: "read_only"
    });
    const basePack = {
      schemaVersion: "1.0.0" as const, id: "test.foreach_detail_drill", version: "1.0.0", name: "Drill pack",
      layer: "l2_environment" as const, environmentId: drillEnv.id, facts: [], lexicon: [],
      rules: [
        mkRule("test.open_item", [
          { atom: { predicate: "node_attr", args: [{ kind: "variable", name: "ctrl", valueType: "nodeId" }, { kind: "literal", value: "role" }, { kind: "literal", value: "link" }] } },
          { atom: { predicate: "offers_action", args: [{ kind: "variable", name: "ctrl", valueType: "nodeId" }, { kind: "literal", value: "activate" }] } }
        ], "activate", "ctrl", 10),
        mkRule("test.return_back", [
          { atom: { predicate: "input_binding", args: [{ kind: "literal", value: "returnToList" }, { kind: "literal", value: true }] } },
          { atom: { predicate: "node_attr", args: [{ kind: "variable", name: "ctrl", valueType: "nodeId" }, { kind: "literal", value: "role" }, { kind: "literal", value: "back_control" }] } },
          { atom: { predicate: "offers_action", args: [{ kind: "variable", name: "ctrl", valueType: "nodeId" }, { kind: "literal", value: "activate" }] } }
        ], "activate", "ctrl", 20),
        mkRule("test.read_list", [
          { atom: { predicate: "offers_action", args: [{ kind: "variable", name: "list", valueType: "nodeId" }, { kind: "literal", value: "read_list" }] } }
        ], "read_list", "list", 50)
      ]
    };
    const pack: KnowledgePack = { ...basePack, digest: computeKnowledgePackDigest(basePack) };
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, pack], drillEnv);
    const goal: GoalSpec = {
      id: "seq-drill-products", kind: "sequence",
      steps: [
        { id: "step-search", kind: "achieve_facts", facts: [{ atom: { predicate: "context_matches", args: [{ kind: "literal", value: "url" }, { kind: "literal", value: "search" }] } }] },
        { id: "step-drill", kind: "for_each", limit: 2, returnToSource: true, source: { id: "src-items", kind: "extract_data", fields: ["title", "url"] }, itemGoal: { id: "item-detail", kind: "extract_data", fields: ["model", "brand", "price", "specs", "url"] } }
      ]
    };
    const ingest = (view: EnvironmentView, stepIndex: number) => {
      const workingMemory = ingestEnvironmentView({ environment: drillEnv, view, lexicon: kb.lexicon, viewSequence: stepIndex, observedAtMs: (stepIndex + 1) * 1_000 });
      return { workingMemory, inferenceState: runStratifiedInference({ kb, workingMemory }) };
    };
    const listView: EnvironmentView = {
      settled: true, context: { url: "https://example.org/search?q=converter" },
      nodes: [
        { ref: "item-1", attributes: { role: "link", label: "Alpha Unit", href: "/items/alpha" }, actions: ["activate"] },
        { ref: "item-2", attributes: { role: "link", label: "Beta Unit", href: "/items/beta" }, actions: ["activate"] },
        { ref: "results", attributes: { role: "list", label: "Results" }, actions: ["read_list"] }
      ]
    };
    const detailView = (url: string, model: string, brand: string, price: string, specs: string): EnvironmentView => ({
      settled: true, context: { url },
      nodes: [
        { ref: "back", attributes: { role: "back_control", label: "Back" }, actions: ["activate"] },
        { ref: "h1", attributes: { role: "heading", kind: "h1", text: model } },
        { ref: "mfr", attributes: { role: "text", kind: "li", text: `Brand: ${brand}` } },
        { ref: "pr", attributes: { role: "text", kind: "text", text: price } },
        { ref: "sp", attributes: { role: "text", kind: "paragraph", text: specs } },
        { ref: "related", attributes: { role: "list", label: "Related items" }, actions: ["read_list"] }
      ]
    });
    const sourcePayload = { rows: [{ title: "Alpha Unit", url: "/items/alpha" }, { title: "Beta Unit", url: "/items/beta" }] };

    // 1. Results view latches step 0 and opens Item 1.
    const s1 = ingest(listView, 0);
    const d1 = decideNextSymbolicStep({ kb, environment: drillEnv, ...s1, goal, dataReturned: [sourcePayload], nowMs: 1_000 });
    expect(d1.latchedStepIndices?.has(0)).toBe(true);
    expect(d1.forEachAction).toBe("open_next_item");
    expect(s1.workingMemory.resolveRef(d1.action!.targetNodeId!)).toBe("item-1");

    // 2. Guard: still on origin list view with activeItemId set -> must NOT shortcut from list page noise.
    const sGuard = ingest({ ...listView, nodes: [...listView.nodes, { ref: "h1", attributes: { role: "heading", kind: "h1", text: "Results" } }, { ref: "b", attributes: { role: "text", kind: "li", text: "Brand: Wrong" } }, { ref: "p", attributes: { role: "text", kind: "text", text: "$1.00" } }, { ref: "s", attributes: { role: "text", kind: "paragraph", text: "Listing page description that must not satisfy detail item goal." } }] }, 1);
    const originTracking = (u: NonNullable<typeof d1.forEachUpdate>) => ({
      ...(u.activeItemId !== undefined ? { activeItemId: u.activeItemId } : {}),
      ...(u.activeItemOriginSignature !== undefined ? { activeItemOriginSignature: u.activeItemOriginSignature } : {}),
      ...(u.activeItemOriginContextKey !== undefined ? { activeItemOriginContextKey: u.activeItemOriginContextKey } : {}),
      activeItemDataStartIndex: 1, sourceDataEndIndex: 1
    });
    const dGuard = decideNextSymbolicStep({ kb, environment: drillEnv, ...sGuard, goal, dataReturned: [sourcePayload], runState: { latchedStepIndices: d1.latchedStepIndices }, trackingState: originTracking(d1.forEachUpdate!), nowMs: 1_500 });
    expect(dGuard.forEachAction).toBe("run_item_goal");

    // 3. Item 1 detail view (with unrelated read_list): extracts immediately and clicks back.
    const s2 = ingest(detailView("https://example.org/items/alpha", "Alpha Unit", "Northstar Audio", "$999.00", "Dual balanced outputs with reference clock and low-noise power rail."), 2);
    const d2 = decideNextSymbolicStep({ kb, environment: drillEnv, ...s2, goal, dataReturned: [sourcePayload], runState: { latchedStepIndices: d1.latchedStepIndices }, trackingState: originTracking(d1.forEachUpdate!), nowMs: 2_000 });
    expect(d2.status).toBe("act");
    expect(d2.forEachAction).toBe("return_to_source");
    expect(s2.workingMemory.resolveRef(d2.action!.targetNodeId!)).toBe("back");
    expect(d2.forEachUpdate?.appendResult).toMatchObject({ itemId: "Alpha Unit", data: [{ model: "Alpha Unit", brand: "Northstar Audio", price: "$999.00", specs: "Dual balanced outputs with reference clock and low-noise power rail.", url: "https://example.org/items/alpha" }] });

    // 4. Back on results view: opens Item 2.
    const visited1 = new Set(["Alpha Unit"]);
    const results1 = [d2.forEachUpdate!.appendResult!];
    const s3 = ingest(listView, 3);
    const d3 = decideNextSymbolicStep({ kb, environment: drillEnv, ...s3, goal, dataReturned: [sourcePayload], runState: { latchedStepIndices: d1.latchedStepIndices, visitedItemIds: visited1, forEachResults: results1 }, trackingState: { visitedItemIds: visited1, forEachResults: results1, sourceDataEndIndex: 1 }, nowMs: 3_000 });
    expect(d3.forEachAction).toBe("open_next_item");
    expect(s3.workingMemory.resolveRef(d3.action!.targetNodeId!)).toBe("item-2");

    // 5. Item 2 detail view (with unrelated read_list): extracts immediately and clicks back.
    const s4 = ingest(detailView("https://example.org/items/beta", "Beta Unit", "Meridian Labs", "1 450,00 €", "Discrete ladder architecture with optical, coaxial, and balanced inputs."), 4);
    const d4 = decideNextSymbolicStep({ kb, environment: drillEnv, ...s4, goal, dataReturned: [sourcePayload], runState: { latchedStepIndices: d1.latchedStepIndices, visitedItemIds: visited1, forEachResults: results1 }, trackingState: { ...originTracking(d3.forEachUpdate!), visitedItemIds: visited1, forEachResults: results1 }, nowMs: 4_000 });
    expect(d4.status).toBe("act");
    expect(d4.forEachAction).toBe("return_to_source");
    expect(d4.forEachUpdate?.appendResult).toMatchObject({ itemId: "Beta Unit", data: [{ model: "Beta Unit", brand: "Meridian Labs", price: "1 450,00 €", specs: "Discrete ladder architecture with optical, coaxial, and balanced inputs.", url: "https://example.org/items/beta" }] });

    // 6. Back on results view after Item 2: entire sequence -> for_each achieves.
    const visited2 = new Set(["Alpha Unit", "Beta Unit"]);
    const results2 = [...results1, d4.forEachUpdate!.appendResult!];
    const s5 = ingest(listView, 5);
    const d5 = decideNextSymbolicStep({ kb, environment: drillEnv, ...s5, goal, dataReturned: [sourcePayload], runState: { latchedStepIndices: d1.latchedStepIndices, visitedItemIds: visited2, forEachResults: results2 }, trackingState: { visitedItemIds: visited2, forEachResults: results2, sourceDataEndIndex: 1 }, nowMs: 5_000 });
    expect(d5.status).toBe("achieved");
  });
});
