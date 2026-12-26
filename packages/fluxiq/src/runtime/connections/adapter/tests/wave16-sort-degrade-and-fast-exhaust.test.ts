import { describe, expect, it } from "vitest";
import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
import type {
  ConditionClause, ConnectionRule, ExtractDataGoalSpec, FactAtom, FactTerm,
  ForEachGoalSpec, GoalSpec, KnowledgePackDigestInput, TransitionRule
} from "@fluxiq/contracts/connections";
import { defineEnvironment, environmentNodeId, z, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { groundAttributeText } from "../../grounding/index.ts";
import { runStratifiedInference } from "../../inference/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { decideNextSymbolicStep, evaluateGoalSatisfaction, shapeSymbolicRunOutputs } from "../../planner/index.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";
import { evaluateSortedResultsSequenceStepDegrade } from "../local-sort-fallback.ts";
import { runSymbolicFluxNode } from "../index.ts";

const lit = (value: string | number | boolean | null): FactTerm => ({ kind: "literal", value });
const v = (name: string, valueType?: string): FactTerm =>
  valueType !== undefined ? { kind: "variable", name, valueType } : { kind: "variable", name };
const atom = (predicate: string, ...args: FactTerm[]): FactAtom => ({ predicate, args });
const when = (factAtom: FactAtom, expectedTruth: "true" | "false" | "unknown" = "true"): ConditionClause => ({
  atom: factAtom,
  expectedTruth
});
const prov = (specificity: number, supportCount = 5) => ({
  supportCount, distinctContextCount: 2, logicalCounterexampleCount: 0, environmentFaultCount: 0,
  specificity, recencyMs: 1_000, linguisticMatchStrength: 1,
  supportIds: ["wave16"], logicalCounterexampleIds: [], source: "wave16"
});
const mkRule = (
  id: string, clauses: readonly ConditionClause[], action: TransitionRule["do"],
  opts: { expect?: TransitionRule["expect"]; supportCount?: number } = {}
): TransitionRule => ({
  kind: "transition", id, name: id, layer: "l2_environment", evidenceGrade: "validated",
  provenance: prov(clauses.length, opts.supportCount), when: [...clauses], do: action,
  expect: opts.expect ?? [], safety: "read_only", enabled: true
});
const mkFact = (id: string, clauses: readonly ConditionClause[], assert: FactAtom): ConnectionRule => ({
  kind: "fact", id, name: id, stratum: 0, layer: "l2_environment", evidenceGrade: "validated",
  provenance: prov(clauses.length, 3), when: [...clauses], assert, assertTruth: "true", enabled: true
});

function makeCatalogEnv() {
  return defineEnvironment({
    id: "wave16-catalog-env", title: "Wave 16 Catalog Env", runtime: "neutral",
    attributes: {
      role: { weight: 3, compare: "exact" }, kind: { weight: 2, compare: "exact" },
      label: { weight: 4, compare: "text" }, status: { state: true },
      title: { weight: 2, compare: "text" }, price: { weight: 2 },
      warranty: { weight: 1 }, expanded: { state: true }, closed: { state: true },
      haspopup: { state: true }, disabled: { state: true }, hidden: { state: true }, modal: { state: true }
    },
    identity: { idFrom: ["role", "label"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
    actions: {
      read_list: { description: "Read rows.", params: z.object({ target: environmentNodeId() }), returns: "data" },
      read: { description: "Read item.", params: z.object({ target: environmentNodeId() }), returns: "data", explorable: true },
      click: { description: "Click control.", params: z.object({ target: environmentNodeId() }), returns: "view", explorable: true },
      activate: { description: "Activate node.", params: z.object({ target: environmentNodeId() }), returns: "view" },
      back: { description: "Return.", params: z.object({}), returns: "view" },
      next_page: { description: "Next batch.", params: z.object({ target: environmentNodeId() }), returns: "view" },
      sort: { description: "Sort results.", params: z.object({ target: environmentNodeId() }), returns: "view" },
      toggle_section: { description: "Toggle section.", params: z.object({ target: environmentNodeId() }), returns: "view", explorable: true }
    },
    guidance: { instructions: "Sort and extract catalog items safely." },
    words: { view: "screen", node: "item" }
  });
}

function makeKb(env: ReturnType<typeof makeCatalogEnv>, rules: readonly ConnectionRule[]) {
  const payload: KnowledgePackDigestInput = {
    schemaVersion: "1.0.0", id: "test.wave16.catalog", version: "0.1.0", name: "Wave 16 Pack",
    layer: "l2_environment", dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id], facts: [], lexicon: [], rules: [...rules]
  };
  return compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, { ...payload, digest: computeKnowledgePackDigest(payload) }], env);
}

const SEARCH_FACT_RULE = mkFact(
  "l2.fact.search-results",
  [when(atom("node_attr", v("n", "nodeId"), lit("status"), lit("search_results")))],
  atom("view_state", lit("search_results"))
);
const SORT_FACT_RULE = mkFact(
  "l2.fact.sorted-results",
  [when(atom("node_attr", v("n", "nodeId"), lit("status"), lit("sorted_results")))],
  atom("view_state", lit("sorted_results"))
);
const READ_RULE = mkRule(
  "l2.read-grid",
  [when(atom("active_goal_kind", lit("extract_data"))), when(atom("offers_action", v("list", "nodeId"), lit("read_list")))],
  { action: "read_list", target: v("list", "nodeId") },
  { supportCount: 20 }
);
const NEXT_RULE = mkRule(
  "l2.next",
  [when(atom("active_goal_kind", lit("extract_data"))), when(atom("offers_action", v("btn", "nodeId"), lit("next_page")))],
  { action: "next_page", target: v("btn", "nodeId") }
);
const SORT_RULE = mkRule(
  "l2.sort-price",
  [when(atom("view_state", lit("sorted_results")), "unknown"), when(atom("offers_action", v("ctrl", "nodeId"), lit("sort")))],
  { action: "sort", target: v("ctrl", "nodeId") },
  { expect: [{ kind: "fact", atom: atom("view_state", lit("sorted_results")) }], supportCount: 2 }
);
const EXTRACT_ONLY_SORT_RULE = mkRule(
  "l2.sort-price-extract-only",
  [when(atom("active_goal_kind", lit("extract_data"))), when(atom("view_state", lit("sorted_results")), "unknown"), when(atom("offers_action", v("ctrl", "nodeId"), lit("sort")))],
  { action: "sort", target: v("ctrl", "nodeId") },
  { expect: [{ kind: "fact", atom: atom("view_state", lit("sorted_results")) }], supportCount: 30 }
);
const OPEN_RULE = mkRule(
  "l2.open-item",
  [
    when(atom("active_goal_kind", lit("for_each"))),
    when(atom("input_binding", lit("targetQuery"), v("q", "string"))),
    when(atom("matches_query", v("item", "nodeId"), v("q", "string"))),
    when(atom("offers_action", v("item", "nodeId"), lit("activate")))
  ],
  { action: "activate", target: v("item", "nodeId") }
);
const DETAIL_READ_RULE = mkRule(
  "l2.read-detail",
  [when(atom("active_goal_kind", lit("extract_data"))), when(atom("view_context", lit("screen"), lit("detail"))), when(atom("offers_action", v("spec", "nodeId"), lit("read_list")))],
  { action: "read_list", target: v("spec", "nodeId") }
);
const RETURN_RULE = mkRule(
  "l2.return-list",
  [when(atom("input_binding", lit("returnToList"), lit(true))), when(atom("view_context", lit("screen"), lit("detail"))), when(atom("offers_action", v("ctrl", "nodeId"), lit("back")))],
  { action: "back", target: v("ctrl", "nodeId") }
);
const RUN_OPTS = { reasoner: "symbolic" as const, recordings: false, offlineEngine: false, teacherOnGap: "off" as const };

function buildEvalContext(env: ReturnType<typeof makeCatalogEnv>, view: EnvironmentView = { settled: true, nodes: [] }, rules: readonly ConnectionRule[] = []) {
  const kb = makeKb(env, rules);
  const wm = ingestEnvironmentView({
    environment: env, view, lexicon: kb.lexicon,
    groundText: (i) => groundAttributeText({ ...i, lexicon: kb.lexicon }),
    viewSequence: 0, observedAtMs: 1_000
  });
  const inf = runStratifiedInference({ kb, workingMemory: wm });
  return { kb, wm, inf };
}

describe("Wave 16.1: graceful sorted_results sequence-step degradation", () => {
  it("degrades sorted_results immediately on specialty search views with zero sort controls and returns locally sorted rows", async () => {
    const env = makeCatalogEnv();
    const kb = makeKb(env, [SEARCH_FACT_RULE, READ_RULE]);
    const view: EnvironmentView = {
      settled: true,
      context: { screen: "coffee_search_results" },
      nodes: [
        { ref: "sr-badge", attributes: { role: "status", status: "search_results", label: "Results" } },
        { ref: "product-grid", attributes: { role: "grid", label: "Coffee Products" }, actions: ["read_list"] },
        { ref: "menu-toggle", attributes: { role: "button", label: "Menu", expanded: false }, actions: ["click"] },
        { ref: "info-link", attributes: { role: "link", label: "Shipping Details" }, actions: ["read"] }
      ]
    };
    const rows = Array.from({ length: 40 }, (_, i) => ({
      title: `Roast ${String(i + 1)}`,
      price: `$${String(50 - i)}.00`
    }));
    const actionsRun: string[] = [];
    const goal: GoalSpec = {
      id: "seq-coffee-sorted",
      kind: "sequence",
      steps: [
        {
          id: "step-search", kind: "achieve_facts",
          facts: [when(atom("view_state", lit("search_results")))],
          inputBindings: { searchQuery: "espresso" }
        },
        {
          id: "step-sort", kind: "achieve_facts",
          facts: [when(atom("view_state", lit("sorted_results")))],
          inputBindings: { sortOption: "price low to high", sortDirection: "asc" }
        },
        {
          id: "step-extract", kind: "extract_data",
          fields: ["title", "price"],
          extraction: { batchLimit: 1, sort: { field: "price", direction: "asc", applyInEnvironment: true } }
        }
      ]
    };

    const outcome = await runSymbolicFluxNode({
      environment: env, kb, goal, options: RUN_OPTS, getView: () => view,
      dispatch: (req) => {
        actionsRun.push(req.action);
        return { ok: true, view, data: { rows, coverage: { more: false } } };
      }
    });

    expect(outcome.status).toBe("achieved");
    expect(actionsRun).toEqual(["read_list"]);
    const shaped = shapeSymbolicRunOutputs(outcome.dataReturned, { goal, kb }) as { rows: { title: string; price: string }[] };
    expect(shaped.rows).toHaveLength(40);
    expect(shaped.rows[0]).toEqual({ title: "Roast 40", price: "$11.00" });
    expect(shaped.rows[39]).toEqual({ title: "Roast 1", price: "$50.00" });
  });

  it("degrades sorted_results ahead of for_each.source and drills items in locally sorted order", async () => {
    const env = makeCatalogEnv();
    const kb = makeKb(env, [SEARCH_FACT_RULE, READ_RULE, OPEN_RULE, DETAIL_READ_RULE, RETURN_RULE]);
    const rows = [
      { title: "Single Origin High", price: "$32.00" },
      { title: "House Blend Low", price: "$16.00" },
      { title: "Reserve Mid", price: "$24.00" }
    ];
    let screen: "list" | "detail" = "list";
    let activeTitle = "";
    const listView: EnvironmentView = {
      settled: true, context: { screen: "coffee_results" },
      nodes: [
        { ref: "sr-badge", attributes: { role: "status", status: "search_results", label: "Search" } },
        { ref: "grid", attributes: { role: "grid", label: "Products" }, actions: ["read_list"] },
        ...rows.map((r, i) => ({ ref: `item-${String(i)}`, attributes: { role: "item", label: r.title, price: r.price }, actions: ["activate"] as const }))
      ]
    };
    const detailView = (title: string): EnvironmentView => ({
      settled: true, context: { screen: "detail" },
      nodes: [
        { ref: "specs", attributes: { role: "list", label: title }, actions: ["read_list"] },
        { ref: "back", attributes: { role: "control", label: "Back" }, actions: ["back"] }
      ]
    });
    const opened: string[] = [];
    const actionsRun: string[] = [];
    const goal: GoalSpec = {
      id: "seq-sort-foreach",
      kind: "sequence",
      steps: [
        { id: "s-search", kind: "achieve_facts", facts: [when(atom("view_state", lit("search_results")))] },
        { id: "s-sort", kind: "achieve_facts", facts: [when(atom("view_state", lit("sorted_results")))], inputBindings: { sortOption: "price asc" } },
        {
          id: "s-fe", kind: "for_each", limit: 2, returnToSource: true,
          source: { id: "fe-src", kind: "extract_data", fields: ["title", "price"], extraction: { rowLimit: 2, sort: { field: "price", direction: "asc", applyInEnvironment: true } } },
          itemGoal: { id: "fe-item", kind: "extract_data", fields: ["warranty"] }
        } as ForEachGoalSpec
      ]
    };

    const outcome = await runSymbolicFluxNode({
      environment: env, kb, goal, options: RUN_OPTS,
      getView: () => (screen === "list" ? listView : detailView(activeTitle)),
      dispatch: (req) => {
        actionsRun.push(req.action);
        if (req.action === "read_list") {
          return screen === "list"
            ? { ok: true, view: listView, data: { rows, coverage: { more: true } } }
            : { ok: true, view: detailView(activeTitle), data: { rows: [{ warranty: "fresh" }], coverage: { more: false } } };
        }
        if (req.action === "activate") {
          activeTitle = rows.find((_, i) => req.targetRef === `item-${String(i)}`)?.title ?? "";
          opened.push(activeTitle);
          screen = "detail";
          return { ok: true, view: detailView(activeTitle) };
        }
        screen = "list";
        return { ok: true, view: listView };
      }
    });

    expect(outcome.status).toBe("achieved");
    expect(actionsRun).not.toContain("read");
    expect(opened).toEqual(["House Blend Low", "Reserve Mid"]);
  });

  it("keeps genuine in-environment sort FIRST for both achieve_facts rules and extract_data-only sort rules", async () => {
    const env = makeCatalogEnv();
    for (const [label, sortRule] of [["achieve_facts rule", SORT_RULE], ["extract_data-only rule", EXTRACT_ONLY_SORT_RULE]] as const) {
      const kb = makeKb(env, [SEARCH_FACT_RULE, SORT_FACT_RULE, sortRule, READ_RULE]);
      let isSorted = false;
      const buildView = (): EnvironmentView => ({
        settled: true, context: { screen: isSorted ? "sorted_screen" : "results_screen" },
        nodes: [
          { ref: "sr-badge", attributes: { role: "status", status: "search_results", label: "Search" } },
          ...(isSorted ? [{ ref: "sorted-badge", attributes: { role: "status", status: "sorted_results", label: "Sorted" } }] : []),
          { ref: "sort-btn", attributes: { role: "control", label: "Sort by price" }, actions: ["sort"] },
          { ref: "grid", attributes: { role: "grid", label: "Items" }, actions: ["read_list"] }
        ]
      });
      const actionsRun: string[] = [];
      const goal: GoalSpec = {
        id: "seq-env-sort-first", kind: "sequence",
        steps: [
          { id: "s0", kind: "achieve_facts", facts: [when(atom("view_state", lit("search_results")))] },
          { id: "s1", kind: "achieve_facts", facts: [when(atom("view_state", lit("sorted_results")))] },
          { id: "s2", kind: "extract_data", fields: ["title", "price"], extraction: { batchLimit: 1, sort: { field: "price", direction: "asc", applyInEnvironment: true } } }
        ]
      };
      const outcome = await runSymbolicFluxNode({
        environment: env, kb, goal, options: RUN_OPTS, getView: buildView,
        dispatch: (req) => {
          actionsRun.push(req.action);
          if (req.action === "sort") {
            isSorted = true;
            return { ok: true, view: buildView() };
          }
          return { ok: true, view: buildView(), data: { rows: [{ title: "A", price: "$10" }, { title: "B", price: "$20" }], coverage: { more: false } } };
        }
      });
      expect(outcome.status, label).toBe("achieved");
      expect(actionsRun, label).toEqual(["sort", "read_list"]);
    }
  });

  it("opens a collapsed sort/filter trigger FIRST; runs genuine sort if revealed, otherwise degrades once and sorts locally", async () => {
    const env = makeCatalogEnv();
    const kb = makeKb(env, [SEARCH_FACT_RULE, SORT_FACT_RULE, SORT_RULE, READ_RULE]);
    const goal: GoalSpec = {
      id: "seq-disclosure-sort", kind: "sequence",
      steps: [
        { id: "s0", kind: "achieve_facts", facts: [when(atom("view_state", lit("search_results")))] },
        { id: "s1", kind: "achieve_facts", facts: [when(atom("view_state", lit("sorted_results")))], inputBindings: { sortOption: "price asc" } },
        { id: "s2", kind: "extract_data", fields: ["title", "price"], extraction: { batchLimit: 1, sort: { field: "price", direction: "asc", applyInEnvironment: true } } }
      ]
    };

    // Case A: collapsed "Sort & Filter" reveals a genuine sort control -> click -> sort -> read_list.
    let drawerOpen = false;
    let isSorted = false;
    const viewWithSort = (): EnvironmentView => ({
      settled: true, context: { screen: "catalog" },
      nodes: [
        { ref: "sr-badge", attributes: { role: "status", status: "search_results", label: "Search" } },
        ...(isSorted ? [{ ref: "sorted-badge", attributes: { role: "status", status: "sorted_results", label: "Sorted" } }] : []),
        { ref: "sf-trigger", attributes: { role: "button", label: "Sort & Filter", expanded: drawerOpen }, actions: ["click"] },
        ...(drawerOpen ? [{ ref: "sort-menu", attributes: { role: "listbox", label: "Sort options" }, children: [{ ref: "sort-price", attributes: { role: "option", label: "Price: Low to High" }, actions: ["sort"] }] }] : []),
        { ref: "grid", attributes: { role: "grid", label: "Catalog" }, actions: ["read_list"] }
      ]
    });
    const actionsA: string[] = [];
    const outcomeA = await runSymbolicFluxNode({
      environment: env, kb, goal, options: RUN_OPTS, getView: viewWithSort,
      dispatch: (req) => {
        actionsA.push(req.action);
        if (req.action === "click") {
          drawerOpen = true;
          return { ok: true, view: viewWithSort() };
        }
        if (req.action === "sort") {
          isSorted = true;
          return { ok: true, view: viewWithSort() };
        }
        return { ok: true, view: viewWithSort(), data: { rows: [{ title: "Low", price: "$10" }, { title: "High", price: "$40" }], coverage: { more: false } } };
      }
    });
    expect(outcomeA.status).toBe("achieved");
    expect(actionsA).toEqual(["click", "sort", "read_list"]);

    // Case B: collapsed "Filters" reveals NO sort control -> click once -> degrade -> read_list sorted locally.
    drawerOpen = false;
    const viewWithoutSort = (): EnvironmentView => ({
      settled: true, context: { screen: "catalog_no_sort" },
      nodes: [
        { ref: "sr-badge", attributes: { role: "status", status: "search_results", label: "Search" } },
        { ref: "filter-trigger", attributes: { role: "button", label: "Filters", expanded: drawerOpen }, actions: ["click"] },
        ...(drawerOpen ? [{ ref: "filter-panel", attributes: { role: "region", label: "Filter facets" } }] : []),
        { ref: "grid", attributes: { role: "grid", label: "Catalog" }, actions: ["read_list"] }
      ]
    });
    const actionsB: string[] = [];
    const outcomeB = await runSymbolicFluxNode({
      environment: env, kb, goal, options: RUN_OPTS, getView: viewWithoutSort,
      dispatch: (req) => {
        actionsB.push(req.action);
        if (req.action === "click") {
          drawerOpen = true;
          return { ok: true, view: viewWithoutSort() };
        }
        return { ok: true, view: viewWithoutSort(), data: { rows: [{ title: "Expensive", price: "$80" }, { title: "Cheap", price: "$20" }], coverage: { more: false } } };
      }
    });
    expect(outcomeB.status).toBe("achieved");
    expect(actionsB).toEqual(["click", "read_list"]);
    const shapedB = shapeSymbolicRunOutputs(outcomeB.dataReturned, { goal, kb }) as { rows: { title: string }[] };
    expect(shapedB.rows.map((r) => r.title)).toEqual(["Cheap", "Expensive"]);
  });

  it("never degrades sorted_results on blocked views, missing extraction.sort, compound facts, latchCompleted: false, or matching recordings", () => {
    const env = makeCatalogEnv();
    const baseGoal: GoalSpec = {
      id: "seq-guard", kind: "sequence",
      steps: [
        { id: "s-sort", kind: "achieve_facts", facts: [when(atom("view_state", lit("sorted_results")))] },
        { id: "s-extract", kind: "extract_data", fields: ["title", "price"], extraction: { sort: { field: "price", direction: "asc", applyInEnvironment: true } } }
      ]
    };
    const mkDecision = (kbDigest: string, snapId: string, goalId: string) => ({
      status: "knowledge_gap" as const,
      goalEvaluation: { truth: "unknown" as const, details: "waiting for sorted_results", activeSubgoal: (baseGoal as { steps: GoalSpec[] }).steps[0]! },
      latchedStepIndices: new Set<number>(),
      proofTree: { id: "p", snapshotId: snapId, modelDigest: kbDigest, stepIndex: 0, decidedAtMs: 1_000, goalId, derivation: [], runnerUps: [] },
      gap: {
        id: "g",
        kind: "missing_decomposition" as const,
        stepIndex: 0,
        snapshotId: snapId,
        detectedAtMs: 1_000,
        summary: "missing sort rule",
        goal: atom("view_state", lit("sorted_results")),
        proofTreeId: "p"
      }
    });

    const blockedViews: readonly [string, EnvironmentView][] = [
      ["unsettled/loading", { settled: false, nodes: [] }],
      ["context loading", { settled: true, context: { loading: "true" }, nodes: [] }],
      ["overlay dialog", { settled: true, nodes: [{ ref: "dlg", attributes: { role: "dialog", modal: true, label: "Consent" } }] }],
      ["auth gate", { settled: true, nodes: [{ ref: "gate", attributes: { role: "banner", label: "Sign in to continue" } }] }]
    ];
    for (const [label, view] of blockedViews) {
      const { kb, wm, inf } = buildEvalContext(env, view);
      const res = evaluateSortedResultsSequenceStepDegrade({
        input: { environment: env, kb, goal: baseGoal, getView: () => view, dispatch: () => ({ ok: true }) },
        decision: mkDecision(kb.modelDigest, wm.snapshotId, "s-sort"),
        workingMemory: wm, inferenceState: inf, history: [], trackingState: {},
        suppressed: new Set(), triedProbeKeys: new Set(), triedSortDisclosureNodeIds: new Set(), consecutiveNoProgressProbes: 0
      });
      expect(res.status, label).toBe("none");
    }

    const cleanView: EnvironmentView = { settled: true, context: { screen: "catalog" }, nodes: [] };
    const { kb, wm, inf } = buildEvalContext(env, cleanView);
    const nonDegradableGoals: readonly [string, GoalSpec][] = [
      ["no subsequent extraction.sort", { id: "g1", kind: "sequence", steps: [{ id: "s0", kind: "achieve_facts", facts: [when(atom("view_state", lit("sorted_results")))] }, { id: "s1", kind: "extract_data", fields: ["title", "price"] }] }],
      ["compound facts", { id: "g2", kind: "sequence", steps: [{ id: "s0", kind: "achieve_facts", facts: [when(atom("view_state", lit("sorted_results"))), when(atom("view_state", lit("filtered_results")))] }, { id: "s1", kind: "extract_data", fields: ["title", "price"], extraction: { sort: { field: "price", direction: "asc", applyInEnvironment: true } } }] }],
      ["latchCompleted: false", { ...baseGoal, latchCompleted: false }]
    ];
    for (const [label, goal] of nonDegradableGoals) {
      const res = evaluateSortedResultsSequenceStepDegrade({
        input: { environment: env, kb, goal, getView: () => cleanView, dispatch: () => ({ ok: true }) },
        decision: mkDecision(kb.modelDigest, wm.snapshotId, "s0"),
        workingMemory: wm, inferenceState: inf, history: [], trackingState: {},
        suppressed: new Set(), triedProbeKeys: new Set(), triedSortDisclosureNodeIds: new Set(), consecutiveNoProgressProbes: 0
      });
      expect(res.status, label).toBe("none");
    }

    // Matching offline recording prevents degrading sorted_results before replay/lookup runs.
    const recView: EnvironmentView = {
      settled: true,
      context: { screen: "catalog" },
      nodes: [{ ref: "sort-btn", attributes: { role: "control", label: "Sort" }, actions: ["sort"] }]
    };
    const recCtx = buildEvalContext(env, recView);
    const sortNodeId = [...recCtx.wm.nodes.keys()].find((id) => recCtx.wm.resolveRef(id) === "sort-btn")!;
    const recDecision = mkDecision(recCtx.kb.modelDigest, recCtx.wm.snapshotId, "s-sort");
    const recRes = evaluateSortedResultsSequenceStepDegrade({
      input: {
        environment: env,
        kb: recCtx.kb,
        goal: baseGoal,
        getView: () => recView,
        dispatch: () => ({ ok: true }),
        gapRecordings: [{
          stepIndex: 0,
          beforeView: recView,
          afterView: recView,
          beforeStateSignature: recCtx.wm.stateSignature,
          afterStateSignature: `${recCtx.wm.stateSignature}_after`,
          diff: { nodesAdded: [], nodesRemoved: [], attrsChanged: [], contextChanged: [] },
          action: { action: "sort", targetNodeId: sortNodeId, params: {}, safety: "read_only", actionKey: `sort::${sortNodeId}::{}` },
          dispatchResult: { ok: true },
          proofTree: recDecision.proofTree,
          recordedAtMs: 1_000
        }]
      },
      decision: recDecision,
      workingMemory: recCtx.wm,
      inferenceState: recCtx.inf,
      history: [],
      trackingState: {},
      suppressed: new Set(),
      triedProbeKeys: new Set(),
      triedSortDisclosureNodeIds: new Set(),
      consecutiveNoProgressProbes: 0
    });
    expect(recRes.status).toBe("none");
  });
});

describe("Wave 16.2 & 16.3: fast post-exhaustion completion and universal best-effort secondary columns", () => {
  it("achieves immediately on Page 2 without wasted safe probes despite unread footer lists", async () => {
    const env = makeCatalogEnv();
    const kb = makeKb(env, [READ_RULE, NEXT_RULE]);
    let page = 1;
    const makeView = (): EnvironmentView => ({
      settled: true, context: { screen: `catalog_p${String(page)}` },
      nodes: [
        { ref: "main-grid", attributes: { role: "grid", label: "Products" }, actions: ["read_list"] },
        { ref: "footer-links", attributes: { role: "list", label: "Footer links" }, actions: ["read_list"] },
        { ref: "card-link", attributes: { role: "link", label: "Details" }, actions: ["read"] },
        ...(page === 1 ? [{ ref: "next-btn", attributes: { role: "control", label: "Next" }, actions: ["next_page"] as const }] : [])
      ]
    });
    const goal: ExtractDataGoalSpec = {
      id: "two-page-optional-url", kind: "extract_data",
      fields: ["title", "price", "publisher", "availability", "url"],
      extraction: { batchLimit: 2 }
    };
    const actionsRun: string[] = [];
    const actionsOnPage2: string[] = [];
    const outcome = await runSymbolicFluxNode({
      environment: env, kb, goal, options: RUN_OPTS, getView: makeView,
      dispatch: (req) => {
        const label = `${req.action}:${req.targetRef ?? ""}`;
        actionsRun.push(label);
        if (page === 2) actionsOnPage2.push(label);
        if (req.action === "next_page") {
          page = 2;
          return { ok: true, view: makeView() };
        }
        const rows = page === 1
          ? [{ title: "Game A", price: "$49.99" }, { title: "Game B", price: "$29.99" }]
          : [{ title: "Game C", price: "$39.99" }, { title: "Game D", price: "$19.99" }];
        return { ok: true, view: makeView(), data: { rows, coverage: { more: true } } };
      }
    });

    expect(outcome.status).toBe("achieved");
    expect(actionsOnPage2).toEqual(["read_list:main-grid"]);
    expect(actionsRun).not.toContain("read:card-link");
    expect(actionsRun.filter((entry) => entry.startsWith("next_page"))).toHaveLength(1);
  });

  it("preserves unread-list discovery on page 1 for unknown columns and preserves quality/filter/sort guards on page 2", () => {
    const env = makeCatalogEnv();
    const { wm, inf } = buildEvalContext(env);
    const page2UnreadState = { batchesRead: 2, distinctPagesRead: 2, sameViewListsRead: 1, hasUnreadListOnCurrentView: true, hasNextBatchControl: false };

    // Page 1 with unread list and unknown column `synopsis` stays open so main list is discovered.
    const page1Unknown = evaluateGoalSatisfaction(
      { id: "p1-syn", kind: "extract_data", fields: ["title", "synopsis"], extraction: { batchLimit: 1 } },
      inf, wm, [{ rows: [{ title: "Sidebar 1" }], coverage: { more: true } }],
      { batchesRead: 1, distinctPagesRead: 1, sameViewListsRead: 1, hasUnreadListOnCurrentView: true }
    );
    expect(page1Unknown.truth).toBe("unknown");

    // Page 2 with unread list and column_collapse error defect stays open.
    const collapsed = evaluateGoalSatisfaction(
      { id: "p2-collapse", kind: "extract_data", fields: ["title", "brand", "steelType"], extraction: { batchLimit: 2 } },
      inf, wm, [{ rows: [{ title: "Foo", brand: "Foo" }, { title: "Bar", brand: "Bar" }, { title: "Baz", brand: "Baz" }], coverage: { more: true } }],
      page2UnreadState
    );
    expect(collapsed.truth).toBe("unknown");

    // Page 2 with unread list and empty filteredRows stays open.
    const emptyFiltered = evaluateGoalSatisfaction(
      { id: "p2-empty-filter", kind: "extract_data", fields: ["title", "price", "steelType"], filter: { kind: "predicate", field: "price", operator: "gte", value: lit(500) }, extraction: { batchLimit: 2 } },
      inf, wm, [{ rows: [{ title: "Knife", price: "$90" }], coverage: { more: true } }],
      page2UnreadState
    );
    expect(emptyFiltered.truth).toBe("unknown");

    // Page 2 with unread list and pending applicable environment sort stays open.
    const waitingSort = evaluateGoalSatisfaction(
      { id: "p2-wait-sort", kind: "extract_data", fields: ["title", "price", "steelType"], extraction: { batchLimit: 2, sort: { field: "price", direction: "asc", applyInEnvironment: true } } },
      inf, wm, [{ rows: [{ title: "Knife", price: "$90" }], coverage: { more: true } }],
      { ...page2UnreadState, hasSortTransitionCandidate: true }
    );
    expect(waitingSort.truth).toBe("unknown");
  });

  it("treats unconstrained absent secondary metadata columns universally as best-effort after exhaustion while keeping strict fields required", () => {
    const env = makeCatalogEnv();
    const { wm, inf } = buildEvalContext(env);
    const exhausted2 = { batchesRead: 2, distinctPagesRead: 2, sameViewListsRead: 1, hasUnreadListOnCurrentView: true, hasNextBatchControl: false };

    const catalogCases: readonly [string, readonly string[]][] = [
      ["CoolStuffInc", ["title", "price", "publisher", "availability"]],
      ["Saucony", ["name", "price", "gender"]],
      ["AuthenticJobs", ["headline", "company", "jobType"]],
      ["Big Agnes", ["label", "price", "capacity", "weight"]],
      ["Carbon Knife Co", ["title", "price", "steelType"]],
      ["Newbury Comics", ["title", "price", "format"]],
      ["Novel domain", ["title", "price", "originRegion", "roastProfile"]]
    ];
    for (const [site, fields] of catalogCases) {
      const idField = fields[0]!;
      const secondaryRow = { [idField]: `${site} Item`, price: "$49.00", company: "Northstar" };
      const res = evaluateGoalSatisfaction(
        { id: site, kind: "extract_data", fields: [...fields], extraction: { batchLimit: 2 } },
        inf, wm, [{ rows: [secondaryRow], coverage: { more: true } }], exhausted2
      );
      expect(res.truth, site).toBe("true");
    }

    const strictExhausted = { batchesRead: 2, distinctPagesRead: 2, hasNextBatchControl: false, hasUnreadListOnCurrentView: false };
    const strictCases: readonly [string, ExtractDataGoalSpec, Record<string, string | number>][] = [
      ["missing title", { id: "s-title", kind: "extract_data", fields: ["title", "price", "steelType"], extraction: { batchLimit: 2 } }, { price: "$90" }],
      ["missing headline", { id: "s-headline", kind: "extract_data", fields: ["headline", "format"], extraction: { batchLimit: 2 } }, { format: "Vinyl" }],
      ["missing price", { id: "s-price", kind: "extract_data", fields: ["title", "price", "steelType"], extraction: { batchLimit: 2 } }, { title: "Gyuto" }],
      ["missing points", { id: "s-points", kind: "extract_data", fields: ["title", "points"], extraction: { batchLimit: 2 } }, { title: "Post" }],
      ["missing score", { id: "s-score", kind: "extract_data", fields: ["title", "score"], extraction: { batchLimit: 2 } }, { title: "Post" }],
      ["missing comments", { id: "s-comments", kind: "extract_data", fields: ["title", "comments"], extraction: { batchLimit: 2 } }, { title: "Post" }],
      ["missing author", { id: "s-author", kind: "extract_data", fields: ["title", "author"], extraction: { batchLimit: 2 } }, { title: "Article" }],
      ["filtered steelType", { id: "s-filter", kind: "extract_data", fields: ["title", "price", "steelType"], filter: { kind: "predicate", field: "steelType", operator: "eq", value: lit("Aogami") }, extraction: { batchLimit: 2 } }, { title: "Gyuto", price: "$200" }],
      ["constrained format", { id: "s-const", kind: "extract_data", fields: ["title", "price", "format"], constraints: [{ field: "format", operator: "eq", value: lit("LP") }], extraction: { batchLimit: 2 } }, { title: "Album", price: "$25" }],
      ["sorted steelType", { id: "s-sort", kind: "extract_data", fields: ["title", "price", "steelType"], extraction: { batchLimit: 2, sort: { field: "steelType", direction: "asc" } } }, { title: "Gyuto", price: "$200" }],
      ["select.orderBy format", { id: "s-sel", kind: "extract_data", fields: ["title", "price", "format"], select: { targetVar: "item", orderBy: "format", direction: "asc" }, extraction: { batchLimit: 2 } }, { title: "Album", price: "$25" }],
      ["minFieldCoverage set", { id: "s-cov", kind: "extract_data", fields: ["title", "price", "steelType"], extraction: { batchLimit: 2, minFieldCoverage: 0.8 } }, { title: "Gyuto", price: "$200" }],
      ["no primary identity col", { id: "s-noid", kind: "extract_data", fields: ["brand", "steelType"], extraction: { batchLimit: 2 } }, { brand: "Kagekiyo" }]
    ];
    for (const [label, goal, row] of strictCases) {
      const res = evaluateGoalSatisfaction(goal, inf, wm, [{ rows: [row], coverage: { more: false } }], strictExhausted);
      expect(res.truth, label).toBe("false");
    }

    // Wave 18: Sparse unconstrained secondary metadata (1/4 rows) is accepted best-effort after pagination exhaustion.
    const partialSecondary = evaluateGoalSatisfaction(
      { id: "partial-steel", kind: "extract_data", fields: ["title", "price", "steelType"], extraction: { batchLimit: 2 } },
      inf, wm,
      [{ rows: [
        { title: "K1", price: "$100", steelType: "White #2" },
        { title: "K2", price: "$120" },
        { title: "K3", price: "$140" },
        { title: "K4", price: "$160" }
      ], coverage: { more: false } }],
      strictExhausted
    );
    expect(partialSecondary.truth).toBe("true");
  });
});
