import { describe, expect, it } from "vitest";
import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
import type {
  ActionSafetyLevel, ConditionClause, ConnectionRule, FactAtom, FactTerm,
  ForEachGoalSpec, GoalSpec, KnowledgePackDigestInput, TransitionRule
} from "@fluxiq/contracts/connections";
import { defineEnvironment, environmentNodeId, z, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { groundAttributeText } from "../../grounding/index.ts";
import { runStratifiedInference } from "../../inference/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import {
  decideNextSymbolicStep, evaluateGoalSatisfaction, findOpenItemNodeByAddress,
  shapeSymbolicRunOutputs, tryShapeForEachOutputs
} from "../../planner/index.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";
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
  supportIds: ["wave19"], logicalCounterexampleIds: [], source: "wave19"
});
const mkRule = (
  id: string, clauses: readonly ConditionClause[], action: TransitionRule["do"],
  opts: { expect?: TransitionRule["expect"]; supportCount?: number; safety?: ActionSafetyLevel } = {}
): TransitionRule => ({
  kind: "transition", id, name: id, layer: "l2_environment", evidenceGrade: "validated",
  provenance: prov(clauses.length, opts.supportCount), when: [...clauses], do: action,
  expect: opts.expect ?? [], safety: opts.safety ?? "read_only", enabled: true
});
const mkFact = (id: string, clauses: readonly ConditionClause[], assert: FactAtom): ConnectionRule => ({
  kind: "fact", id, name: id, stratum: 0, layer: "l2_environment", evidenceGrade: "validated",
  provenance: prov(clauses.length, 3), when: [...clauses], assert, assertTruth: "true", enabled: true
});

function makeEnv() {
  return defineEnvironment({
    id: "wave19-neutral-env", title: "Wave 19 Neutral Env", runtime: "neutral",
    attributes: {
      role: { weight: 3, compare: "exact" }, kind: { weight: 2, compare: "exact" },
      label: { weight: 4, compare: "text" }, text: { weight: 2, compare: "text" },
      href: { weight: 2, compare: "exact" }, url: { weight: 2, compare: "exact" },
      status: { state: true }, title: { weight: 2, compare: "text" },
      price: { weight: 2 }, model: { weight: 2 }, specs: { weight: 2 },
      inStock: { state: true }, disabled: { state: true }, hidden: { state: true }
    },
    identity: { idFrom: ["role", "label", "href"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
    actions: {
      read_list: { description: "Read rows.", params: z.object({ target: environmentNodeId() }), returns: "data", repeatable: true },
      read: { description: "Read node.", params: z.object({ target: environmentNodeId().optional() }), returns: "data", offeredOn: "shown", explorable: true },
      click: { description: "Click control.", params: z.object({ target: environmentNodeId() }), returns: "view", explorable: true },
      enter_text: { description: "Enter text.", params: z.object({ target: environmentNodeId(), text: z.string() }), returns: "view" },
      sort: { description: "Sort results.", params: z.object({ target: environmentNodeId() }), returns: "view" },
      next_page: { description: "Next batch.", params: z.object({ target: environmentNodeId() }), returns: "view" },
      back: { description: "Return.", params: z.object({}), returns: "view" },
      commit_order: { description: "Purchase item.", params: z.object({ target: environmentNodeId() }), returns: "view", lasting: "money" }
    },
    guidance: { instructions: "Search, extract, drill into items, and return cleanly." },
    words: { view: "screen", node: "item" }
  });
}

function makeKb(env: ReturnType<typeof makeEnv>, rules: readonly ConnectionRule[]) {
  const payload: KnowledgePackDigestInput = {
    schemaVersion: "1.0.0", id: "test.wave19.foreach", version: "0.1.0", name: "Wave 19 Pack",
    layer: "l2_environment", dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id], facts: [], lexicon: [], rules: [...rules]
  };
  return compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, { ...payload, digest: computeKnowledgePackDigest(payload) }], env);
}

const SEARCH_FACT = mkFact(
  "l2.fact.search-results",
  [when(atom("node_attr", v("n", "nodeId"), lit("status"), lit("search_results")))],
  atom("view_state", lit("search_results"))
);
const SEARCH_ENTER = mkRule(
  "l2.search-enter",
  [
    when(atom("active_goal_kind", lit("achieve_facts"))),
    when(atom("node_attr", v("f", "nodeId"), lit("role"), lit("search_input"))),
    when(atom("input_binding", lit("searchQuery"), v("q", "string"))),
    when(atom("offers_action", v("f", "nodeId"), lit("enter_text")))
  ],
  { action: "enter_text", target: v("f", "nodeId"), params: { text: v("q", "string") } },
  { safety: "reversible" }
);
const READ_LIST = mkRule(
  "l2.read-list",
  [when(atom("active_goal_kind", lit("extract_data"))), when(atom("offers_action", v("list", "nodeId"), lit("read_list")))],
  { action: "read_list", target: v("list", "nodeId") },
  { supportCount: 20 }
);
const OPEN_BY_QUERY = mkRule(
  "l2.open-item",
  [
    when(atom("active_goal_kind", lit("for_each"))),
    when(atom("input_binding", lit("targetQuery"), v("q", "string"))),
    when(atom("matches_query", v("item", "nodeId"), v("q", "string"))),
    when(atom("offers_action", v("item", "nodeId"), lit("click")))
  ],
  { action: "click", target: v("item", "nodeId") }
);
const RETURN_RULE = mkRule(
  "l2.return-list",
  [
    when(atom("active_goal_kind", lit("for_each"))),
    when(atom("input_binding", lit("returnToList"), lit(true))),
    when(atom("offers_action", v("ctrl", "nodeId"), lit("back")))
  ],
  { action: "back", target: v("ctrl", "nodeId") }
);
const SORT_RULE = mkRule(
  "l2.sort-price",
  [when(atom("view_state", lit("sorted_results")), "unknown"), when(atom("offers_action", v("ctrl", "nodeId"), lit("sort")))],
  { action: "sort", target: v("ctrl", "nodeId") },
  { expect: [{ kind: "fact", atom: atom("view_state", lit("sorted_results")) }], supportCount: 2 }
);
const NEXT_RULE = mkRule(
  "l2.next",
  [when(atom("active_goal_kind", lit("extract_data"))), when(atom("offers_action", v("btn", "nodeId"), lit("next_page")))],
  { action: "next_page", target: v("btn", "nodeId") }
);
const RUN_OPTS = { reasoner: "symbolic" as const, recordings: false, offlineEngine: false, teacherOnGap: "off" as const };

function buildCtx(env: ReturnType<typeof makeEnv>, view: EnvironmentView, rules: readonly ConnectionRule[] = []) {
  const kb = makeKb(env, rules);
  const wm = ingestEnvironmentView({
    environment: env, view, lexicon: kb.lexicon,
    groundText: (i) => groundAttributeText({ ...i, lexicon: kb.lexicon }),
    viewSequence: 0, observedAtMs: 1_000
  });
  const inf = runStratifiedInference({ kb, workingMemory: wm });
  return { kb, wm, inf };
}

function makeSequenceGoal(): GoalSpec {
  return {
    id: "seq-catalog-drilldown",
    kind: "sequence",
    latchCompleted: true,
    steps: [
      {
        id: "step-search",
        kind: "achieve_facts",
        facts: [when(atom("view_state", lit("search_results")))],
        inputBindings: { searchQuery: "compact unit", targetQuery: "compact unit" }
      },
      {
        id: "step-foreach",
        kind: "for_each",
        limit: 3,
        returnToSource: true,
        source: {
          id: "src-extract",
          kind: "extract_data",
          fields: ["title"],
          extraction: {
            rowLimit: 3,
            sort: { field: "price", direction: "asc", applyInEnvironment: true },
            sourceHint: "matching units in order"
          }
        },
        itemGoal: {
          id: "item-extract",
          kind: "extract_data",
          fields: ["title", "model", "price", "specs", "url"]
        }
      } as ForEachGoalSpec
    ]
  };
}

describe("Wave 19: KitchenAid-shaped for_each drill-down recovery", () => {
  it("runs search -> read_list -> local sort -> drills untitled href-only items 1..3 -> handles sparse detail cols -> returns -> achieves", async () => {
    const env = makeEnv();
    const kb = makeKb(env, [SEARCH_FACT, SEARCH_ENTER, READ_LIST, OPEN_BY_QUERY, RETURN_RULE]);
    const catalog = [
      {
        title: "Unit Omega", price: "$499.00", model: "U-900", specs: "900W steel",
        url: "https://catalog.example/items/unit-omega.html?queryID=batch1"
      },
      {
        title: "Unit Beta", price: "$24.99", model: "U-024", specs: "compact kit",
        url: "https://catalog.example/items/unit-beta.html?queryID=batch1"
      },
      {
        title: "Unit Alpha", price: "$4.99", model: "U-004", specs: "replacement cap",
        url: "https://catalog.example/items/unit-alpha.html?queryID=batch1"
      },
      {
        title: "Unit Gamma", price: "$129.00", model: "U-129", specs: undefined,
        url: "https://catalog.example/items/unit-gamma.html?queryID=batch1"
      }
    ];
    let stage: "home" | "results" | "detail" = "home";
    let activeItem: (typeof catalog)[number] | undefined;
    const openedUrls: string[] = [];
    const actionsRun: string[] = [];

    const homeView: EnvironmentView = {
      settled: true,
      context: { screen: "home", url: "https://catalog.example/" },
      nodes: [{ ref: "search-box", attributes: { role: "search_input", label: "Search" }, actions: ["enter_text"] }]
    };
    const resultsView: EnvironmentView = {
      settled: true,
      context: { screen: "results", url: "https://catalog.example/search?q=compact+unit" },
      nodes: [
        { ref: "sr-flag", attributes: { role: "status", status: "search_results", label: "Search results" } },
        { ref: "grid", attributes: { role: "list", label: "Items" }, actions: ["read_list"] },
        // Deliberately untitled card links (no label/text/accessibleName), matching KitchenAid's <a> nodes.
        ...catalog.map((item, idx) => ({
          ref: `card-${String(idx)}`,
          attributes: { role: "link", kind: "link", href: item.url },
          actions: ["click"] as const
        }))
      ]
    };
    const detailView = (item: (typeof catalog)[number]): EnvironmentView => ({
      settled: true,
      context: { screen: "detail", url: item.url },
      nodes: [
        { ref: "detail-table", attributes: { role: "list", label: "Details" }, actions: ["read_list"] },
        { ref: "back-btn", attributes: { role: "control", label: "Back" }, actions: ["back"] }
      ]
    });
    const goal = makeSequenceGoal();

    const outcome = await runSymbolicFluxNode({
      environment: env, kb, goal, options: RUN_OPTS,
      getView: () => (stage === "home" ? homeView : stage === "results" ? resultsView : detailView(activeItem!)),
      dispatch: (req) => {
        actionsRun.push(req.action);
        if (req.action === "enter_text") {
          stage = "results";
          return { ok: true, view: resultsView };
        }
        if (req.action === "read_list") {
          if (stage === "results") {
            return {
              ok: true, view: resultsView,
              data: {
                rows: catalog.map((item) => ({
                  c_grid_h3_heading: item.title,
                  c_grid_price: item.price,
                  c_grid_url: item.url
                })),
                coverage: { complete: true, more: true }
              }
            };
          }
          const detailRow: Record<string, string> = {
            title: activeItem!.title,
            model: activeItem!.model,
            price: activeItem!.price,
            url: activeItem!.url
          };
          if (activeItem!.specs !== undefined) detailRow.specs = activeItem!.specs;
          return { ok: true, view: detailView(activeItem!), data: { rows: [detailRow], coverage: { complete: true, more: false } } };
        }
        if (req.action === "click") {
          const idx = Number((req.targetRef ?? "").replace("card-", ""));
          activeItem = catalog[idx];
          openedUrls.push(activeItem!.url);
          stage = "detail";
          return { ok: true, view: detailView(activeItem!) };
        }
        stage = "results";
        return { ok: true, view: resultsView };
      }
    });

    expect(outcome.status).toBe("achieved");
    expect(stage).toBe("results");
    expect(actionsRun).not.toContain("read");
    expect(openedUrls).toEqual([
      "https://catalog.example/items/unit-alpha.html?queryID=batch1",
      "https://catalog.example/items/unit-beta.html?queryID=batch1",
      "https://catalog.example/items/unit-gamma.html?queryID=batch1"
    ]);
    const shaped = shapeSymbolicRunOutputs(outcome.dataReturned, { goal, kb }) as {
      columns: string[];
      rows: Array<Record<string, string | null>>;
    };
    expect(shaped.columns).toEqual(["title", "model", "price", "specs", "url"]);
    expect(shaped.rows).toEqual([
      {
        title: "Unit Alpha", model: "U-004", price: "$4.99", specs: "replacement cap",
        url: "https://catalog.example/items/unit-alpha.html?queryID=batch1"
      },
      {
        title: "Unit Beta", model: "U-024", price: "$24.99", specs: "compact kit",
        url: "https://catalog.example/items/unit-beta.html?queryID=batch1"
      },
      {
        title: "Unit Gamma", model: "U-129", price: "$129.00", specs: null,
        url: "https://catalog.example/items/unit-gamma.html?queryID=batch1"
      }
    ]);
  });

  it("completes items via detail view-summary fallback when detail views lack read_list and secondary columns", async () => {
    const env = makeEnv();
    const kb = makeKb(env, [SEARCH_FACT, READ_LIST, OPEN_BY_QUERY, RETURN_RULE]);
    const rows = [
      { title: "High Item", price: "$90.00", url: "https://catalog.example/p/high" },
      { title: "Low Item", price: "$10.00", url: "https://catalog.example/p/low" },
      { title: "Mid Item", price: "$40.00", url: "https://catalog.example/p/mid" }
    ];
    let stage: "results" | "detail" = "results";
    let activeItem = rows[0]!;
    const opened: string[] = [];

    const resultsView: EnvironmentView = {
      settled: true,
      context: { screen: "results", url: "https://catalog.example/search" },
      nodes: [
        { ref: "sr-flag", attributes: { role: "status", status: "search_results", label: "Results" } },
        { ref: "grid", attributes: { role: "list", label: "Items" }, actions: ["read_list"] },
        ...rows.map((r, i) => ({
          ref: `link-${String(i)}`,
          attributes: { role: "link", kind: "link", href: r.url },
          actions: ["click"] as const
        }))
      ]
    };
    const detailView = (item: (typeof rows)[number]): EnvironmentView => ({
      settled: true,
      context: { screen: "detail", url: item.url, title: item.title, price: item.price },
      nodes: [
        { ref: "heading", attributes: { role: "heading", label: item.title, price: item.price, url: item.url } },
        { ref: "back-btn", attributes: { role: "control", label: "Back" }, actions: ["back"] }
      ]
    });

    const outcome = await runSymbolicFluxNode({
      environment: env, kb, goal: makeSequenceGoal(), options: RUN_OPTS,
      getView: () => (stage === "results" ? resultsView : detailView(activeItem)),
      dispatch: (req) => {
        if (req.action === "read_list") {
          return { ok: true, view: resultsView, data: { rows, coverage: { complete: true, more: false } } };
        }
        if (req.action === "click") {
          activeItem = rows[Number((req.targetRef ?? "").replace("link-", ""))]!;
          opened.push(activeItem.title);
          stage = "detail";
          return { ok: true, view: detailView(activeItem) };
        }
        stage = "results";
        return { ok: true, view: resultsView };
      }
    });

    expect(outcome.status).toBe("achieved");
    expect(stage).toBe("results");
    expect(opened).toEqual(["Low Item", "Mid Item", "High Item"]);
  });

  it("does not regress to extract_source on a sort control once sourceDataEndIndex is frozen after item #1", () => {
    const env = makeEnv();
    const view: EnvironmentView = {
      settled: true,
      context: { screen: "results", url: "https://catalog.example/search" },
      nodes: [
        { ref: "sr-flag", attributes: { role: "status", status: "search_results", label: "Results" } },
        { ref: "sort-btn", attributes: { role: "control", label: "Sort by price" }, actions: ["sort"] },
        { ref: "card-0", attributes: { role: "link", href: "https://catalog.example/p/low" }, actions: ["click"] },
        { ref: "card-1", attributes: { role: "link", href: "https://catalog.example/p/mid" }, actions: ["click"] },
        { ref: "card-2", attributes: { role: "link", href: "https://catalog.example/p/high" }, actions: ["click"] }
      ]
    };
    const { kb, wm, inf } = buildCtx(env, view, [SEARCH_FACT, SORT_RULE, OPEN_BY_QUERY]);
    const decision = decideNextSymbolicStep({
      kb, environment: env, workingMemory: wm, inferenceState: inf,
      goal: makeSequenceGoal(),
      dataReturned: [
        {
          rows: [
            { title: "High", price: "$90", url: "https://catalog.example/p/high" },
            { title: "Low", price: "$10", url: "https://catalog.example/p/low" },
            { title: "Mid", price: "$40", url: "https://catalog.example/p/mid" }
          ],
          coverage: { more: true }
        },
        { rows: [{ title: "Low", model: "M1", price: "$10", specs: "ok", url: "https://catalog.example/p/low" }] }
      ],
      trackingState: {
        latchedStepIndices: new Set([0]),
        visitedItemIds: new Set(["Low"]),
        sourceDataEndIndex: 1,
        forEachResults: [{ itemId: "Low" }]
      },
      nowMs: 2_000
    });

    expect(decision.status).toBe("act");
    expect(decision.forEachAction).toBe("open_next_item");
    expect(decision.forEachUpdate?.activeItemId).toBe("Mid");
    expect(wm.resolveRef(decision.action!.targetNodeId!)).toBe("card-1");
  });

  it("preserves open_next_item phase when allowLocalSortFallback retry still hits knowledge_gap", () => {
    const env = makeEnv();
    const view: EnvironmentView = {
      settled: true,
      context: { screen: "results", url: "https://catalog.example/search" },
      nodes: [
        { ref: "sr-flag", attributes: { role: "status", status: "search_results", label: "Results" } },
        { ref: "sort-btn", attributes: { role: "control", label: "Sort" }, actions: ["sort"] }
      ]
    };
    const sortOnlyWithImpossiblePrecond = mkRule(
      "l2.sort-blocked",
      [
        when(atom("view_state", lit("sorted_results")), "unknown"),
        when(atom("offers_action", v("ctrl", "nodeId"), lit("sort")))
      ],
      { action: "sort", target: v("ctrl", "nodeId") },
      { expect: [{ kind: "fact", atom: atom("view_state", lit("sorted_results")) }] }
    );
    const { kb, wm, inf } = buildCtx(env, view, [SEARCH_FACT, sortOnlyWithImpossiblePrecond, OPEN_BY_QUERY]);
    const sortNodeId = [...wm.nodes.keys()].find((id) => wm.resolveRef(id) === "sort-btn")!;
    const decision = decideNextSymbolicStep({
      kb, environment: env, workingMemory: wm, inferenceState: inf,
      goal: makeSequenceGoal(),
      dataReturned: [{ rows: [{ title: "Only", price: "$10", url: "https://catalog.example/p/missing" }], coverage: { more: false } }],
      // Sort rule is applicable only when not suppressed; simulate an empty sort outcome via impossible history on open_next_item check.
      suppressedActionKeys: new Set([`${wm.stateSignature}::l2.sort-blocked::${sortNodeId}`]),
      nowMs: 2_000
    });

    expect(decision.status).toBe("knowledge_gap");
    expect(decision.forEachAction).toBe("open_next_item");
  });

  it("enforces fail-closed address matching (path normalization, ambiguity, safety, extra preconditions, suppression)", () => {
    const env = makeEnv();
    const view: EnvironmentView = {
      settled: true,
      context: { screen: "results", url: "https://catalog.example/search" },
      nodes: [
        { ref: "rel-link", attributes: { role: "link", href: "/items/widget-1.html?queryID=fresh" }, actions: ["click"] },
        { ref: "amb-1", attributes: { role: "link", href: "https://catalog.example/items/dup?id=1" }, actions: ["click"] },
        { ref: "amb-2", attributes: { role: "link", href: "https://catalog.example/items/dup?id=2" }, actions: ["click"] },
        { ref: "buy-link", attributes: { role: "link", href: "https://catalog.example/items/buy", label: "Add to cart" }, actions: ["click"] },
        { ref: "hidden-link", attributes: { role: "link", href: "https://catalog.example/items/hidden", hidden: true }, actions: ["click"] },
        { ref: "oos-link", attributes: { role: "link", href: "https://catalog.example/items/oos", inStock: false }, actions: ["click"] },
        { ref: "lasting-link", attributes: { role: "link", href: "https://catalog.example/items/lasting" }, actions: ["commit_order"] }
      ]
    };
    const stockRule = mkRule(
      "l2.open-instock",
      [
        when(atom("active_goal_kind", lit("for_each"))),
        when(atom("input_binding", lit("targetQuery"), v("q", "string"))),
        when(atom("matches_query", v("item", "nodeId"), v("q", "string"))),
        when(atom("node_attr", v("item", "nodeId"), lit("inStock"), lit(true))),
        when(atom("offers_action", v("item", "nodeId"), lit("click")))
      ],
      { action: "click", target: v("item", "nodeId") }
    );
    const { kb, wm, inf } = buildCtx(env, view, [stockRule]);

    // Relative href with changed queryID matches uniquely via path_only.
    expect(findOpenItemNodeByAddress(wm, "https://catalog.example/items/widget-1.html?queryID=old", env)).toMatchObject({
      ref: "rel-link",
      matchKind: "path_only"
    });
    // Ambiguous query-differentiated routes refuse path_only fallback.
    expect(findOpenItemNodeByAddress(wm, "https://catalog.example/items/dup?id=3", env)).toBeUndefined();
    // Blocked / hidden / lasting nodes are rejected.
    expect(findOpenItemNodeByAddress(wm, "https://catalog.example/items/buy", env)).toBeUndefined();
    expect(findOpenItemNodeByAddress(wm, "https://catalog.example/items/hidden", env)).toBeUndefined();
    expect(findOpenItemNodeByAddress(wm, "https://catalog.example/items/lasting", env)).toBeUndefined();

    // Extra precondition `node_attr(item, "inStock", true)` is NOT bypassed when false.
    const oosDecision = decideNextSymbolicStep({
      kb, environment: env, workingMemory: wm, inferenceState: inf,
      goal: {
        id: "fe-oos", kind: "for_each", limit: 1,
        source: { id: "s", kind: "extract_data", fields: ["title"] },
        itemGoal: { id: "i", kind: "extract_data", fields: ["specs"] }
      },
      dataReturned: [{ rows: [{ title: "Out of stock", url: "https://catalog.example/items/oos" }], coverage: { more: false } }],
      nowMs: 2_000
    });
    expect(oosDecision.status).toBe("knowledge_gap");

    // Suppressed candidate key prevents address fallback from retrying a suppressed node.
    const kbOpen = makeKb(env, [OPEN_BY_QUERY]);
    const infOpen = runStratifiedInference({ kb: kbOpen, workingMemory: wm });
    const relNodeId = [...wm.nodes.keys()].find((id) => wm.resolveRef(id) === "rel-link")!;
    const suppressedDecision = decideNextSymbolicStep({
      kb: kbOpen, environment: env, workingMemory: wm, inferenceState: infOpen,
      goal: {
        id: "fe-suppressed", kind: "for_each", limit: 1,
        source: { id: "s", kind: "extract_data", fields: ["title"] },
        itemGoal: { id: "i", kind: "extract_data", fields: ["specs"] }
      },
      dataReturned: [{ rows: [{ title: "Widget 1", url: "https://catalog.example/items/widget-1.html?queryID=old" }], coverage: { more: false } }],
      suppressedActionKeys: new Set([`${wm.stateSignature}::l2.open-item::${relNodeId}`]),
      nowMs: 2_000
    });
    expect(suppressedDecision.status).toBe("knowledge_gap");
  });

  it("shapes overlapping-column multi-batch for_each outputs with raw keys, local sort, and explicit sourceDataEndIndex", () => {
    const goal: ForEachGoalSpec = {
      id: "fe-shape",
      kind: "for_each",
      limit: 2,
      returnToSource: true,
      source: {
        id: "src",
        kind: "extract_data",
        fields: ["title"],
        extraction: { rowLimit: 2, sort: { field: "price", direction: "asc", applyInEnvironment: true } }
      },
      itemGoal: { id: "item", kind: "extract_data", fields: ["title", "model", "price", "specs", "url"] }
    };
    const dataReturned = [
      { rows: [{ c_grid_h3_heading: "Expensive", c_grid_price: "$99.00", c_grid_url: "https://e.test/3" }] },
      { rows: [{ c_grid_h3_heading: "Cheapest", c_grid_price: "$9.00", c_grid_url: "https://e.test/1" }, { c_grid_h3_heading: "Middle", c_grid_price: "$29.00", c_grid_url: "https://e.test/2" }] },
      { rows: [{ title: "Cheapest", model: "M-1", price: "$9.00", specs: "S-1", url: "https://e.test/1" }] },
      { rows: [{ title: "Middle", model: "M-2", price: "$29.00", specs: "S-2", url: "https://e.test/2" }] }
    ];

    const autoShaped = tryShapeForEachOutputs({ goal, dataReturned }) as {
      columns: string[];
      rows: Array<Record<string, string | null>>;
      batchesRead: number;
    };
    expect(autoShaped.batchesRead).toBe(2);
    expect(autoShaped.columns).toEqual(["title", "model", "price", "specs", "url"]);
    expect(autoShaped.rows).toEqual([
      { title: "Cheapest", model: "M-1", price: "$9.00", specs: "S-1", url: "https://e.test/1" },
      { title: "Middle", model: "M-2", price: "$29.00", specs: "S-2", url: "https://e.test/2" }
    ]);

    const explicitShaped = tryShapeForEachOutputs({ goal, dataReturned, sourceDataEndIndex: 2 }) as {
      batchesRead: number;
      rows: Array<Record<string, string | null>>;
    };
    expect(explicitShaped.batchesRead).toBe(2);
    expect(explicitShaped.rows).toHaveLength(2);
  });

  it("uses source.extraction.rowLimit in evaluateGoalSatisfaction when goal.limit is omitted", () => {
    const env = makeEnv();
    const { wm, inf } = buildCtx(env, { settled: true, context: { screen: "results" }, nodes: [] }, [NEXT_RULE]);
    const goal: ForEachGoalSpec = {
      id: "fe-rowlimit-only",
      kind: "for_each",
      source: {
        id: "src",
        kind: "extract_data",
        fields: ["title", "price"],
        extraction: { rowLimit: 2 }
      },
      itemGoal: { id: "item", kind: "extract_data", fields: ["specs"] }
    };
    const res = evaluateGoalSatisfaction(
      goal, inf, wm,
      [{ rows: [{ title: "A", price: "$15" }, { title: "B", price: "$25" }], coverage: { more: true } }],
      { batchesRead: 1, hasNextBatchControl: true }
    );
    expect(res.truth).toBe("unknown");
    expect(res.activeSubgoal?.id).toBe("item");
  });
});
