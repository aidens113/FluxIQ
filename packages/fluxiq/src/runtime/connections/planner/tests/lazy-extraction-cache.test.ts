import { performance } from "node:perf_hooks";
import type { ExtractDataGoalSpec, ForEachGoalSpec, TransitionRule } from "@fluxiq/contracts/connections";
import { defineEnvironment, z, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { describe, expect, it, vi } from "vitest";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { groundAttributeText } from "../../grounding/index.ts";
import { runStratifiedInference } from "../../inference/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";
import {
  decideNextSymbolicStep,
  evaluateGoalSatisfaction,
  extractAndShapeRecords,
  extractRecordsFromWorkingMemory
} from "../index.ts";
import { atom, clause, createRichEnv, lit, makePack, makeTrans, v } from "./end-to-end-fixture.ts";

const NEUTRAL_ENV = defineEnvironment({
  id: "test-lazy-extract-env",
  title: "Lazy Extraction Test Env",
  runtime: "neutral",
  attributes: {
    role: { weight: 3, compare: "exact", showToModel: false },
    text: { weight: 3, compare: "text" },
    label: { weight: 3, compare: "text" },
    title: { weight: 3, compare: "text" },
    resource_ref: { weight: 2, compare: "exact" },
    rowIndex: { weight: 1, compare: "exact", showToModel: false },
    colIndex: { weight: 1, compare: "exact", showToModel: false }
  },
  identity: { idFrom: ["role", "text", "label", "title"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
  actions: {
    activate: { description: "Activate control.", params: z.object({}), returns: "view" }
  },
  guidance: { instructions: "Read neutral records." },
  words: { view: "screen", node: "item" }
});

function buildState(view: EnvironmentView) {
  const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0], NEUTRAL_ENV);
  const workingMemory = ingestEnvironmentView({
    environment: NEUTRAL_ENV,
    view,
    lexicon: kb.lexicon,
    groundText: (input) =>
      groundAttributeText({
        nodeId: input.nodeId,
        attribute: input.attribute,
        text: input.text,
        lexicon: input.lexicon ?? kb.lexicon,
        stepIndex: input.stepIndex,
        observedAtMs: input.observedAtMs
      }),
    viewSequence: 0,
    observedAtMs: 1_000
  });
  const inferenceState = runStratifiedInference({ kb, workingMemory });
  return { kb, workingMemory, inferenceState };
}

function makeGridView(title: string, rows: readonly [string, string][]): EnvironmentView {
  return {
    settled: true,
    nodes: [
      {
        ref: "data-grid",
        attributes: { role: "grid", title },
        children: [
          {
            ref: "hdr",
            attributes: { role: "header_row", rowIndex: 0 },
            children: [
              { ref: "h0", attributes: { role: "columnheader", text: "Title" } },
              { ref: "h1", attributes: { role: "columnheader", text: "Price" } }
            ]
          },
          ...rows.map(([label, price], index) => ({
            ref: `r-${String(index)}`,
            attributes: { role: "row", rowIndex: index + 1 },
            children: [
              { ref: `c-${String(index)}-0`, attributes: { role: "cell", text: label } },
              { ref: `c-${String(index)}-1`, attributes: { role: "cell", text: price } }
            ]
          }))
        ]
      }
    ]
  };
}

describe("planner/lazy-extraction-cache", () => {
  it("skips WM enrichment scan when filtered payload rows already satisfy required field coverage", () => {
    const { workingMemory, inferenceState, kb } = buildState(
      makeGridView("Missions", [
        ["Apollo 11", "$0"],
        ["AS-201", "$0"]
      ])
    );
    const getSpy = vi.spyOn(workingMemory.observationsByPredicate, "get");

    const goal: ExtractDataGoalSpec = {
      kind: "extract_data",
      fields: ["mission", "launchDate", "crew", "duration"],
      filter: {
        kind: "predicate",
        field: "label",
        operator: "matches_concept",
        value: { kind: "literal", value: "landed on the Moon" },
        valueKind: "text"
      }
    };

    const shaped = extractAndShapeRecords({
      goal,
      payloads: [
        {
          rows: [
            // Pre-filter unmanned flight lacks `duration` and `crew`.
            { Mission: "AS-201", "Launch date": "Feb 26, 1966", Summary: "Uncrewed suborbital test." },
            {
              Mission: "Apollo 11",
              "Launch date": "Jul 16, 1969",
              Crew: "Armstrong, Aldrin, Collins",
              Duration: "8d 3h 18m",
              Summary: "First crewed mission that landed on the Moon."
            },
            {
              Mission: "Apollo 12",
              "Launch date": "Nov 14, 1969",
              Crew: "Conrad, Gordon, Bean",
              Duration: "10d 4h 36m",
              Summary: "Second mission that landed on the Moon."
            }
          ],
          coverage: { more: false }
        }
      ],
      workingMemory,
      inferenceState,
      kb
    });

    expect(shaped.usedWorkingMemoryFallback).toBe(false);
    expect(shaped.missingRequiredFields).toEqual([]);
    expect(shaped.rows).toHaveLength(2);
    expect(shaped.rows.map((row) => row.mission)).toEqual(["Apollo 11", "Apollo 12"]);

    const gridScans = getSpy.mock.calls.filter(([predicate]) => predicate === "grid_cell");
    expect(gridScans).toHaveLength(0);
  });

  it("still enriches from WM when filter matches 0 rows because a filter field is missing on raw payload rows", () => {
    const { workingMemory, inferenceState, kb } = buildState(
      makeGridView("Catalog", [
        ["Alpha Kit", "$15.00"],
        ["Beta Kit", "$80.00"]
      ])
    );
    const getSpy = vi.spyOn(workingMemory.observationsByPredicate, "get");

    const shaped = extractAndShapeRecords({
      goal: {
        kind: "extract_data",
        fields: ["title"],
        constraints: [{ field: "price", operator: "lt", value: { kind: "literal", value: 25 } }]
      },
      payloads: [[{ title: "Alpha Kit" }, { title: "Beta Kit" }]],
      workingMemory,
      inferenceState,
      kb
    });

    expect(shaped.usedWorkingMemoryFallback).toBe(true);
    expect(shaped.rows).toEqual([{ title: "Alpha Kit" }]);
    const gridScans = getSpy.mock.calls.filter(([predicate]) => predicate === "grid_cell");
    expect(gridScans).toHaveLength(1);
  });

  it("memoizes extractRecordsFromWorkingMemory per (workingMemory, inferenceState, sourceHint) and reuses base scan for summary fallback", () => {
    const first = buildState(makeGridView("Catalog", [["Alpha", "$10"]]));
    const second = buildState(makeGridView("Catalog", [["Beta", "$20"]]));

    const firstSpy = vi.spyOn(first.workingMemory.observationsByPredicate, "get");
    const secondSpy = vi.spyOn(second.workingMemory.observationsByPredicate, "get");

    const run1 = extractRecordsFromWorkingMemory(first.workingMemory, first.inferenceState, {
      sourceHint: "catalog",
      requestedFields: ["title", "price"]
    });
    const run2 = extractRecordsFromWorkingMemory(first.workingMemory, first.inferenceState, {
      sourceHint: "catalog",
      requestedFields: ["title", "price"]
    });
    const run3 = extractRecordsFromWorkingMemory(first.workingMemory, first.inferenceState, {
      sourceHint: "catalog",
      allowViewSummaryFallback: true,
      requestedFields: ["title", "price"]
    });
    const run4 = extractRecordsFromWorkingMemory(first.workingMemory, first.inferenceState, {
      sourceHint: "catalog",
      allowViewSummaryFallback: true,
      requestedFields: ["title", "price"]
    });

    expect(run1).toBe(run2);
    expect(run3).toBe(run4);
    expect(run1).toHaveLength(1);
    expect(firstSpy.mock.calls.filter(([predicate]) => predicate === "grid_cell")).toHaveLength(1);

    // Distinct sourceHint computes once for that hint; distinct workingMemory snapshot computes independently.
    const hintRun = extractRecordsFromWorkingMemory(first.workingMemory, first.inferenceState, {
      sourceHint: "other"
    });
    expect(hintRun).toHaveLength(1);
    expect(firstSpy.mock.calls.filter(([predicate]) => predicate === "grid_cell")).toHaveLength(2);

    const secondRun = extractRecordsFromWorkingMemory(second.workingMemory, second.inferenceState, {
      sourceHint: "catalog"
    });
    expect(secondRun[0]?.title).toBe("Beta");
    expect(secondSpy.mock.calls.filter(([predicate]) => predicate === "grid_cell")).toHaveLength(1);
  });

  it("does not scan WM for for_each sourceGoal when sourcePayloads already satisfy limit across open and drill-down steps", () => {
    const env = createRichEnv();
    const rules: readonly TransitionRule[] = [
      makeTrans(
        "l2.trans.open-matching-target",
        [
          clause(atom("input_binding", lit("targetQuery"), v("q", "string"))),
          clause(atom("matches_query", v("ctrl", "nodeId"), v("q", "string"))),
          clause(atom("offers_action", v("ctrl", "nodeId"), lit("activate")))
        ],
        "activate",
        v("ctrl", "nodeId"),
        "read_only",
        { supportCount: 18 }
      ),
      makeTrans(
        "l2.trans.read-list-extract",
        [
          clause(atom("active_goal_kind", lit("extract_data"))),
          clause(atom("offers_action", v("list", "nodeId"), lit("read_list")))
        ],
        "read_list",
        v("list", "nodeId"),
        "read_only",
        { supportCount: 20 }
      )
    ];
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, makePack(rules)], env);

    const indexView: EnvironmentView = {
      settled: true,
      context: { route: "/docs/Array", title: "Array Reference" },
      nodes: [
        {
          ref: "tbl-terms",
          attributes: { role: "grid", label: "Methods" },
          actions: ["read_list"],
          children: [
            {
              ref: "hdr",
              attributes: { role: "row" },
              actions: [],
              children: [
                { ref: "h1", attributes: { role: "columnheader", label: "term" }, actions: [] },
                { ref: "h2", attributes: { role: "columnheader", label: "description" }, actions: [] }
              ]
            },
            {
              ref: "r1",
              attributes: { role: "row" },
              actions: [],
              children: [
                { ref: "link-at", attributes: { role: "cell", label: "Array.prototype.at()" }, actions: ["activate"] },
                { ref: "desc-at", attributes: { role: "cell", label: "Element at index" }, actions: [] }
              ]
            },
            {
              ref: "r2",
              attributes: { role: "row" },
              actions: [],
              children: [
                { ref: "link-map", attributes: { role: "cell", label: "Array.prototype.map()" }, actions: ["activate"] },
                { ref: "desc-map", attributes: { role: "cell", label: "Maps elements" }, actions: [] }
              ]
            }
          ]
        }
      ]
    };

    const detailView: EnvironmentView = {
      settled: true,
      context: { route: "/docs/Array/at", title: "Array.prototype.at()" },
      nodes: [
        { ref: "detail-h1", attributes: { kind: "h1", text: "Array.prototype.at()" }, actions: [] },
        {
          ref: "detail-p",
          attributes: { kind: "paragraph", text: "The at method takes an integer value and returns the item." },
          actions: []
        }
      ]
    };

    const indexWm = ingestEnvironmentView({
      environment: env,
      view: indexView,
      lexicon: kb.lexicon,
      viewSequence: 0,
      observedAtMs: 1_000
    });
    const indexInf = runStratifiedInference({ kb, workingMemory: indexWm });
    const detailWm = ingestEnvironmentView({
      environment: env,
      view: detailView,
      lexicon: kb.lexicon,
      viewSequence: 1,
      observedAtMs: 2_000
    });
    const detailInf = runStratifiedInference({ kb, workingMemory: detailWm });

    // Source requests ["id", "title"] with rowLimit 2, while read_list rows only have {term, term_url, description}
    // (missing "id" on every row, matching the MDN glossary shape).
    const forEachGoal: ForEachGoalSpec = {
      id: "drill-glossary",
      kind: "for_each",
      limit: 2,
      returnToSource: true,
      source: {
        id: "glossary-source",
        kind: "extract_data",
        fields: ["id", "title"],
        extraction: { rowLimit: 2 }
      },
      itemGoal: {
        id: "glossary-item",
        kind: "extract_data",
        fields: ["method", "summary"]
      }
    };

    const sourcePayload = {
      rows: [
        { term: "Array.prototype.at()", term_url: "/docs/Array/at", description: "Element at index" },
        { term: "Array.prototype.map()", term_url: "/docs/Array/map", description: "Maps elements" },
        { term: "Array.prototype.filter()", term_url: "/docs/Array/filter", description: "Filters elements" }
      ],
      coverage: { more: false }
    };

    const indexSpy = vi.spyOn(indexWm.observationsByPredicate, "get");

    // Step 1: evaluateGoalSatisfaction directly + decideNextSymbolicStep for item 1.
    const eval1 = evaluateGoalSatisfaction(forEachGoal, indexInf, indexWm, [sourcePayload], { batchesRead: 1 });
    expect(eval1.truth).toBe("unknown");
    expect(eval1.activeSubgoal?.id).toBe("glossary-item");

    const step1 = decideNextSymbolicStep({
      kb,
      environment: env,
      workingMemory: indexWm,
      inferenceState: indexInf,
      goal: forEachGoal,
      dataReturned: [sourcePayload],
      trackingState: { batchesRead: 1 },
      nowMs: 1_000
    });
    expect(step1.status).toBe("act");
    expect(step1.forEachAction).toBe("open_next_item");
    expect(indexWm.resolveRef(step1.action!.targetNodeId!)).toBe("link-at");

    // Step 2: detail view with activeItemId set does not rescan sourceGoal.
    const step2 = decideNextSymbolicStep({
      kb,
      environment: env,
      workingMemory: detailWm,
      inferenceState: detailInf,
      goal: forEachGoal,
      dataReturned: [sourcePayload],
      trackingState: {
        batchesRead: 1,
        activeItemId: step1.forEachUpdate!.activeItemId!,
        activeItemOriginSignature: step1.forEachUpdate!.activeItemOriginSignature!,
        ...(step1.forEachUpdate?.activeItemOriginContextKey !== undefined
          ? { activeItemOriginContextKey: step1.forEachUpdate.activeItemOriginContextKey }
          : {}),
        activeItemDataStartIndex: 1,
        sourceDataEndIndex: 1
      },
      nowMs: 2_000
    });
    expect(step2.forEachAction).toBe("return_to_source");
    expect(step2.forEachUpdate?.markVisitedItemId).toBe(step1.forEachUpdate!.activeItemId);

    // Step 3: back on index view for item 2, still 0 WM grid scans.
    const step3 = decideNextSymbolicStep({
      kb,
      environment: env,
      workingMemory: indexWm,
      inferenceState: indexInf,
      goal: forEachGoal,
      dataReturned: [sourcePayload],
      trackingState: {
        batchesRead: 1,
        visitedItemIds: new Set([step1.forEachUpdate!.activeItemId!]),
        forEachResults: step2.forEachUpdate?.appendResult !== undefined ? [step2.forEachUpdate.appendResult] : [],
        sourceDataEndIndex: 1
      },
      nowMs: 3_000
    });
    expect(step3.status).toBe("act");
    expect(step3.forEachAction).toBe("open_next_item");
    expect(indexWm.resolveRef(step3.action!.targetNodeId!)).toBe("link-map");

    const indexGridScans = indexSpy.mock.calls.filter(([predicate]) => predicate === "grid_cell");
    expect(indexGridScans).toHaveLength(0);
  });

  it("memoizes extractAndShapeRecords across repeated calls and invalidates on payload or binding changes", () => {
    const goal: ExtractDataGoalSpec = {
      kind: "extract_data",
      fields: ["title", "points"],
      filter: {
        kind: "predicate",
        field: "points",
        operator: "gte",
        value: { kind: "variable", name: "minPoints" }
      },
      extraction: { sort: { field: "points", direction: "desc" } }
    };
    const batch1 = [
      { title: "Alpha", points: 10 },
      { title: "Beta", points: 40 }
    ];
    const payloads = [batch1];

    const first = extractAndShapeRecords({ goal, payloads, inputBindings: { minPoints: 5 } });
    const second = extractAndShapeRecords({ goal, payloads: [...payloads], inputBindings: { minPoints: 5 } });
    expect(second).toBe(first);
    expect(first.rows.map((row) => row.title)).toEqual(["Beta", "Alpha"]);

    // Changing inputBindings produces a distinct result.
    const filtered = extractAndShapeRecords({ goal, payloads, inputBindings: { minPoints: 20 } });
    expect(filtered).not.toBe(first);
    expect(filtered.rows.map((row) => row.title)).toEqual(["Beta"]);

    // Pushing a new batch onto payloads invalidates the memo entry even with same array reference.
    payloads.push([{ title: "Gamma", points: 90 }]);
    const expanded = extractAndShapeRecords({ goal, payloads, inputBindings: { minPoints: 5 } });
    expect(expanded).not.toBe(first);
    expect(expanded.rows.map((row) => row.title)).toEqual(["Gamma", "Beta", "Alpha"]);
  });

  it("pre-indexes derived facts by nodeId and deduplicates repeating-group owners linearly", () => {
    const groupCount = 250;
    const nodes = Array.from({ length: groupCount }, (_, i) => ({
      ref: `item-${i}`,
      attributes: { role: "card", text: `Item ${i}` },
      children: [{ ref: `item-${i}-label`, attributes: { role: "title", text: `Entry ${i}` } }]
    }));
    const { workingMemory, inferenceState } = buildState({
      settled: true,
      nodes: [{ ref: "feed", attributes: { role: "list" }, children: nodes }]
    });
    expect(workingMemory.observationsByPredicate.get("grid_cell") ?? []).toHaveLength(0);

    const nodeIds = [...workingMemory.nodes.keys()].filter((id) => id !== workingMemory.rootNodeIds[0]);
    const itemNodeIds = nodeIds.filter((id) => workingMemory.resolveRef(id)?.startsWith("item-") && !workingMemory.resolveRef(id)?.endsWith("-label"));
    expect(itemNodeIds).toHaveLength(groupCount);

    // Augment observations with synthetic repeating_group, record_member, and duplicate record_owner entries.
    const groupObs = itemNodeIds.flatMap((memberId, i) => [
      {
        id: `syn-rg-${i}`,
        predicate: "repeating_group",
        args: [{ kind: "nodeId" as const, nodeId: workingMemory.rootNodeIds[0]! }, { kind: "literal" as const, value: `grp-${i}` }, { kind: "literal" as const, value: 1 }],
        truth: "true" as const,
        stepIndex: 0,
        observedAtMs: 1_000,
        evidenceGrade: "observed_fact" as const,
        source: "test"
      },
      {
        id: `syn-rm-${i}`,
        predicate: "record_member",
        args: [{ kind: "literal" as const, value: `grp-${i}` }, { kind: "nodeId" as const, nodeId: memberId }, { kind: "literal" as const, value: 0 }],
        truth: "true" as const,
        stepIndex: 0,
        observedAtMs: 1_000,
        evidenceGrade: "observed_fact" as const,
        source: "test"
      },
      {
        id: `syn-ro-a-${i}`,
        predicate: "record_owner",
        args: [{ kind: "nodeId" as const, nodeId: memberId }, { kind: "literal" as const, value: `grp-${i}` }],
        truth: "true" as const,
        stepIndex: 0,
        observedAtMs: 1_000,
        evidenceGrade: "observed_fact" as const,
        source: "test"
      },
      {
        id: `syn-ro-b-${i}`,
        predicate: "record_owner",
        args: [{ kind: "nodeId" as const, nodeId: memberId }, { kind: "literal" as const, value: `grp-${i}` }],
        truth: "true" as const,
        stepIndex: 0,
        observedAtMs: 1_000,
        evidenceGrade: "observed_fact" as const,
        source: "test"
      }
    ]);

    const syntheticByPred = new Map(workingMemory.observationsByPredicate);
    syntheticByPred.set("repeating_group", groupObs.filter((o) => o.predicate === "repeating_group"));
    syntheticByPred.set("record_member", groupObs.filter((o) => o.predicate === "record_member"));
    syntheticByPred.set("record_owner", groupObs.filter((o) => o.predicate === "record_owner"));
    const syntheticWm = { ...workingMemory, observationsByPredicate: syntheticByPred };

    const derivedPrices = itemNodeIds.map((nodeId, i) => ({
      id: `drv-price-${i}`,
      predicate: "container_price",
      args: [{ kind: "nodeId" as const, nodeId }, { kind: "literal" as const, value: (i + 1) * 10 }],
      truth: "true" as const,
      ruleId: "test.price",
      stratum: 0,
      layer: "l2_environment" as const,
      evidenceGrade: "validated" as const,
      bindings: {},
      supportingIds: [],
      derivationStep: {
        id: `step-price-${i}`,
        kind: "fact_rule" as const,
        sourceId: "test.price",
        atom: { predicate: "container_price", args: [{ kind: "nodeId" as const, nodeId }, { kind: "literal" as const, value: (i + 1) * 10 }] },
        truth: "true" as const,
        layer: "l2_environment" as const,
        evidenceGrade: "validated" as const
      }
    }));
    const derivedMetrics = itemNodeIds.map((nodeId, i) => ({
      id: `drv-metric-${i}`,
      predicate: "record_metric",
      args: [{ kind: "nodeId" as const, nodeId }, { kind: "literal" as const, value: i + 1 }, { kind: "literal" as const, value: "points" }],
      truth: "true" as const,
      ruleId: "test.metric",
      stratum: 0,
      layer: "l2_environment" as const,
      evidenceGrade: "validated" as const,
      bindings: {},
      supportingIds: [],
      derivationStep: {
        id: `step-metric-${i}`,
        kind: "fact_rule" as const,
        sourceId: "test.metric",
        atom: { predicate: "record_metric", args: [{ kind: "nodeId" as const, nodeId }, { kind: "literal" as const, value: i + 1 }, { kind: "literal" as const, value: "points" }] },
        truth: "true" as const,
        layer: "l2_environment" as const,
        evidenceGrade: "validated" as const
      }
    }));
    const derivedByPred = new Map(inferenceState.derivedFactsByPredicate);
    derivedByPred.set("container_price", derivedPrices);
    derivedByPred.set("record_metric", derivedMetrics);
    const syntheticInf = { ...inferenceState, derivedFactsByPredicate: derivedByPred };

    const started = performance.now();
    const records = extractRecordsFromWorkingMemory(syntheticWm, syntheticInf);
    const elapsedMs = performance.now() - started;

    expect(records).toHaveLength(groupCount);
    expect(records[0]?.price).toBe(10);
    expect(records[0]?.points).toBe(1);
    expect(records[groupCount - 1]?.price).toBe(groupCount * 10);
    expect(records[groupCount - 1]?.points).toBe(groupCount);
    expect(elapsedMs).toBeLessThan(250);
  });
});
