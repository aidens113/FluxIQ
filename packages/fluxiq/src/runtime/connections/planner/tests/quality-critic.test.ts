import type { GoalSpec } from "@fluxiq/contracts/connections";
import { defineEnvironment, z } from "@fluxiq/contracts/environment-nodes";
import { describe, expect, it } from "vitest";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { runStratifiedInference } from "../../inference/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";
import { evaluateExtractQuality, evaluateGoalSatisfaction } from "../index.ts";

const TEST_ENV = defineEnvironment({
  id: "test-quality-critic-env",
  title: "Quality Critic Test Env",
  runtime: "neutral",
  attributes: {
    role: { weight: 3, compare: "exact" }
  },
  identity: { idFrom: ["role"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
  actions: {
    activate: { description: "Activate control.", params: z.object({}), returns: "view" }
  },
  guidance: { instructions: "Evaluate extracted quality neutrally." },
  words: { view: "screen", node: "item" }
});

function buildContext() {
  const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0], TEST_ENV);
  const workingMemory = ingestEnvironmentView({
    environment: TEST_ENV,
    view: { settled: true, nodes: [] },
    lexicon: kb.lexicon,
    viewSequence: 0,
    observedAtMs: 1_000
  });
  const inferenceState = runStratifiedInference({ kb, workingMemory });
  return { workingMemory, inferenceState };
}

describe("planner/quality-critic & 0-row filtered goal-check guard", () => {
  it("refuses false achieved on 0-row filtered/constrained extract_data while views/pagination/search-filter transitions remain", () => {
    const { workingMemory, inferenceState } = buildContext();
    const filteredGoal: GoalSpec = {
      id: "g-filtered-zero",
      kind: "extract_data",
      fields: ["title", "points"],
      filter: { kind: "predicate", field: "points", operator: "gte", value: { kind: "literal", value: 100 } }
    };
    const nonMatchingWithClosedCoverage = [{ rows: [{ title: "Low", points: 10 }], coverage: { more: false } }];

    const openPager = evaluateGoalSatisfaction(
      filteredGoal,
      inferenceState,
      workingMemory,
      nonMatchingWithClosedCoverage,
      { batchesRead: 1, hasNextBatchControl: true, hasUnreadListOnCurrentView: false }
    );
    expect(openPager.truth).toBe("unknown");
    expect(openPager.qualityDefects?.some((d) => d.kind === "empty_filtered_result" && d.severity === "error")).toBe(true);

    const openList = evaluateGoalSatisfaction(
      filteredGoal,
      inferenceState,
      workingMemory,
      nonMatchingWithClosedCoverage,
      { batchesRead: 1, sameViewListsRead: 1, hasNextBatchControl: false, hasUnreadListOnCurrentView: true }
    );
    expect(openList.truth).toBe("unknown");
    expect(openList.qualityDefects?.some((d) => d.kind === "empty_filtered_result" && d.severity === "error")).toBe(true);

    const pendingSearch = evaluateGoalSatisfaction(
      filteredGoal,
      inferenceState,
      workingMemory,
      nonMatchingWithClosedCoverage,
      { batchesRead: 1, hasNextBatchControl: false, hasUnreadListOnCurrentView: false, hasPendingFilterOrSearchAction: true }
    );
    expect(pendingSearch.truth).toBe("unknown");
    expect(pendingSearch.qualityDefects?.some((d) => d.kind === "empty_filtered_result" && d.severity === "error")).toBe(true);

    const noCoverageNoFlags = evaluateGoalSatisfaction(
      filteredGoal,
      inferenceState,
      workingMemory,
      [{ rows: [{ title: "Low", points: 10 }] }],
      { batchesRead: 1 }
    );
    expect(noCoverageNoFlags.truth).toBe("unknown");
    expect(noCoverageNoFlags.qualityDefects?.some((d) => d.kind === "empty_filtered_result" && d.severity === "error")).toBe(true);

    const exhausted = evaluateGoalSatisfaction(
      filteredGoal,
      inferenceState,
      workingMemory,
      nonMatchingWithClosedCoverage,
      { batchesRead: 1, hasNextBatchControl: false, hasUnreadListOnCurrentView: false }
    );
    expect(exhausted.truth).toBe("true");
    expect(exhausted.qualityDefects?.some((d) => d.kind === "empty_filtered_result" && d.severity === "warning")).toBe(true);

    const constrainedGoal: GoalSpec = {
      id: "g-constrained-zero",
      kind: "extract_data",
      fields: ["title", "points"],
      constraints: [
        { field: "points", operator: "gte", value: { kind: "literal", value: 500 } }
      ]
    };
    const constrainedOpen = evaluateGoalSatisfaction(
      constrainedGoal,
      inferenceState,
      workingMemory,
      [{ rows: [{ title: "Low", points: 10 }] }],
      { batchesRead: 1, hasNextBatchControl: false, hasUnreadListOnCurrentView: true, sameViewListsRead: 1 }
    );
    expect(constrainedOpen.truth).toBe("unknown");
    expect(constrainedOpen.qualityDefects?.some((d) => d.kind === "empty_filtered_result")).toBe(true);
  });

  it("detects column collapse and unparseable numeric fields without flagging valid single-row or uniform columns", () => {
    const { workingMemory, inferenceState } = buildContext();
    const collapsedGoal: GoalSpec = {
      id: "g-collapsed",
      kind: "extract_data",
      fields: ["title", "author", "price"]
    };
    const collapsedRows = [
      { title: "Widget Alpha", author: "Widget Alpha", price: "Read details" },
      { title: "Widget Beta", author: "Widget Beta", price: "More info" },
      { title: "Widget Gamma", author: "Widget Gamma", price: "Inspect item" }
    ];

    const report = evaluateExtractQuality({ goal: collapsedGoal, rows: collapsedRows, filteredRows: collapsedRows });
    expect(report.ok).toBe(false);
    expect(report.defects.some((d) => d.kind === "column_collapse" && d.fields.includes("title") && d.fields.includes("author") && d.ratio === 1)).toBe(true);
    expect(report.defects.some((d) => d.kind === "unparseable_numeric_field" && d.fields[0] === "price" && d.ratio === 0)).toBe(true);

    const blockedWhileUnread = evaluateGoalSatisfaction(
      collapsedGoal,
      inferenceState,
      workingMemory,
      [{ rows: collapsedRows, coverage: { more: false } }],
      { batchesRead: 1, sameViewListsRead: 1, hasUnreadListOnCurrentView: true, hasNextBatchControl: false }
    );
    expect(blockedWhileUnread.truth).toBe("unknown");
    expect(blockedWhileUnread.qualityDefects?.some((d) => d.kind === "column_collapse")).toBe(true);
    expect(blockedWhileUnread.qualityDefects?.some((d) => d.kind === "unparseable_numeric_field")).toBe(true);

    const exhaustedWithDefects = evaluateGoalSatisfaction(
      collapsedGoal,
      inferenceState,
      workingMemory,
      [{ rows: collapsedRows, coverage: { more: false } }],
      { batchesRead: 1, sameViewListsRead: 1, hasUnreadListOnCurrentView: false, hasNextBatchControl: false }
    );
    expect(exhaustedWithDefects.truth).toBe("true");
    expect(exhaustedWithDefects.qualityDefects?.length).toBeGreaterThanOrEqual(2);

    const validGoal: GoalSpec = {
      id: "g-valid",
      kind: "extract_data",
      fields: ["title", "name", "price", "rating", "currency", "price_url"]
    };
    const validRows = [
      { title: "Aero", name: "Aero", price: "$1,290.00", rating: "4.8 out of 5 stars", currency: "USD", price_url: "/p/1" },
      { title: "Trail", name: "Trail", price: "1 290,00 €", rating: "4.6 / 5", currency: "USD", price_url: "/p/2" },
      { title: "Road", name: "Road", price: "Free", rating: 4.9, currency: "USD", price_url: "/p/3" }
    ];
    expect(evaluateExtractQuality({ goal: validGoal, rows: validRows, filteredRows: validRows })).toEqual({ ok: true, defects: [] });
    expect(
      evaluateExtractQuality({
        goal: { id: "g-single", kind: "extract_data", fields: ["title", "author"] },
        rows: [{ title: "Echo", author: "Echo" }],
        filteredRows: [{ title: "Echo", author: "Echo" }]
      })
    ).toEqual({ ok: true, defects: [] });
    expect(
      evaluateExtractQuality({
        goal: { id: "g-two", kind: "extract_data", fields: ["title", "author"] },
        rows: [
          { title: "Echo", author: "Echo" },
          { title: "Nova", author: "Nova" }
        ],
        filteredRows: [
          { title: "Echo", author: "Echo" },
          { title: "Nova", author: "Nova" }
        ]
      })
    ).toEqual({ ok: true, defects: [] });
  });
});
