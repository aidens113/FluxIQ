import { describe, expect, it } from "vitest";
import type { ExtractDataGoalSpec, FactRule, TransitionRule } from "@fluxiq/contracts/connections";
import { z } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { FLUXIQ_GLOBAL_MODEL_V0, FLUXIQ_GLOBAL_MODEL_V1 } from "../../global-model/index.ts";
import { compilePlainEnglishGoal } from "../../goal-compiler/index.ts";
import { groundAttributeText } from "../../grounding/index.ts";
import { runStratifiedInference } from "../../inference/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";
import {
  decideNextSymbolicStep,
  extractAndShapeRecords,
  runSymbolicBenchmarkLoop
} from "../index.ts";
import { atom, clause, createRichEnv, lit, makePack, makeTrans, v } from "./end-to-end-fixture.ts";

function makeFactRule(
  id: string,
  stratum: number,
  when: FactRule["when"],
  assertAtom: FactRule["assert"]
): FactRule {
  return {
    kind: "fact",
    id,
    name: id,
    layer: "l2_environment",
    evidenceGrade: "validated",
    provenance: {
      supportCount: 5,
      distinctContextCount: 2,
      logicalCounterexampleCount: 0,
      environmentFaultCount: 0,
      specificity: when.length,
      recencyMs: 1_000,
      linguisticMatchStrength: 1,
      supportIds: ["iter4-test"],
      logicalCounterexampleIds: [],
      source: "iter4-test"
    },
    stratum,
    when: [...when],
    assert: assertAtom,
    assertTruth: "true",
    enabled: true
  };
}

function makeCanonicalL2Rules(): readonly (FactRule | TransitionRule)[] {
  return [
    makeFactRule(
      "l2.fact.search-query-entered",
      1,
      [
        clause(atom("node_attr", v("f", "nodeId"), lit("kind"), lit("field[search]"))),
        clause(atom("input_binding", lit("searchQuery"), v("q", "string"))),
        clause(atom("matches_query", v("f", "nodeId"), lit("value"), v("q", "string")))
      ],
      atom("search_query_entered", lit(true))
    ),
    makeFactRule(
      "l2.fact.view-state-search-results",
      0,
      [clause(atom("node_attr", v("n", "nodeId"), lit("status"), lit("search_results")))],
      atom("view_state", lit("search_results"))
    ),
    makeFactRule(
      "l2.fact.view-state-sorted-results",
      0,
      [clause(atom("node_attr", v("n", "nodeId"), lit("status"), lit("sorted_results")))],
      atom("view_state", lit("sorted_results"))
    ),
    makeFactRule(
      "l2.fact.view-state-show",
      0,
      [clause(atom("node_attr", v("n", "nodeId"), lit("status"), lit("show")))],
      atom("view_state", lit("show"))
    ),
    makeFactRule(
      "l2.fact.view-state-target",
      0,
      [clause(atom("node_attr", v("n", "nodeId"), lit("status"), lit("apollo_program")))],
      atom("view_state", lit("apollo_program"))
    ),
    makeTrans(
      "l2.trans.type-search-query",
      [
        clause(atom("node_attr", v("f", "nodeId"), lit("kind"), lit("field[search]"))),
        clause(atom("input_binding", lit("searchQuery"), v("q", "string"))),
        clause(atom("matches_query", v("f", "nodeId"), lit("value"), v("q", "string")), "unknown"),
        clause(atom("offers_action", v("f", "nodeId"), lit("type")))
      ],
      "type",
      v("f", "nodeId"),
      "read_only",
      { params: { text: v("q", "string") }, supportCount: 22 }
    ),
    makeTrans(
      "l2.trans.click-search-submit-after-entry",
      [
        clause(atom("search_query_entered", lit(true))),
        clause(atom("view_state", lit("search_results")), "unknown"),
        clause(atom("node_attr", v("btn", "nodeId"), lit("kind"), lit("button"))),
        clause(atom("phrase_concept", v("btn", "nodeId"), lit("search"), lit("neutral"))),
        clause(atom("offers_action", v("btn", "nodeId"), lit("activate")))
      ],
      "activate",
      v("btn", "nodeId"),
      "read_only",
      { supportCount: 21 }
    ),
    makeTrans(
      "l2.trans.click-nav-category",
      [
        clause(atom("node_attr", v("ctrl", "nodeId"), lit("kind"), lit("nav_item"))),
        clause(atom("input_binding", lit("navCategory"), v("cat", "string"))),
        clause(atom("matches_query", v("ctrl", "nodeId"), v("cat", "string"))),
        clause(atom("offers_action", v("ctrl", "nodeId"), lit("activate")))
      ],
      "activate",
      v("ctrl", "nodeId"),
      "read_only",
      { supportCount: 23 }
    ),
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
      "l2.trans.select-sort-option",
      [
        clause(atom("node_attr", v("sel", "nodeId"), lit("kind"), lit("select"))),
        clause(atom("phrase_concept", v("sel", "nodeId"), lit("sort_control"), lit("neutral"))),
        clause(atom("input_binding", lit("sortOption"), v("opt", "string"))),
        clause(atom("matches_query", v("sel", "nodeId"), lit("value"), v("opt", "string")), "unknown"),
        clause(atom("offers_action", v("sel", "nodeId"), lit("select")))
      ],
      "select",
      v("sel", "nodeId"),
      "read_only",
      { params: { option: v("opt", "string") }, supportCount: 20 }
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
    ),
    makeTrans(
      "l2.trans.navigate-back-after-read",
      [
        clause(atom("input_binding", lit("returnToList"), lit(true))),
        clause(atom("node_present", v("anyNode", "nodeId")))
      ],
      "press_key",
      undefined,
      "read_only",
      { params: { key: lit("Escape") }, supportCount: 5 }
    )
  ];
}

function makeMethodsGridNode(firstTitle = "Array.at", secondTitle = "Array.map") {
  return {
    ref: "tbl-methods",
    attributes: { role: "grid", label: "Methods" },
    actions: [],
    children: [
      {
        ref: "hdr",
        attributes: { role: "row" },
        actions: [],
        children: [
          { ref: "h1", attributes: { role: "columnheader", label: "id" }, actions: [] },
          { ref: "h2", attributes: { role: "columnheader", label: "title" }, actions: [] }
        ]
      },
      {
        ref: "r1",
        attributes: { role: "row" },
        actions: [],
        children: [
          { ref: "r1-c1", attributes: { role: "cell", label: "m-at" }, actions: [] },
          { ref: "r1-c2", attributes: { role: "cell", label: firstTitle }, actions: ["activate"] }
        ]
      },
      {
        ref: "r2",
        attributes: { role: "row" },
        actions: [],
        children: [
          { ref: "r2-c1", attributes: { role: "cell", label: "m-map" }, actions: [] },
          { ref: "r2-c2", attributes: { role: "cell", label: secondTitle }, actions: ["activate"] }
        ]
      }
    ]
  };
}

describe("Iteration 4 canonical contract alignment between Goal Compiler and Planner", () => {
  const compilerKb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V1]);

  it("compiles search -> sort -> extract from plain English and runs canonical L2 rules (including FactRule on step-level searchQuery)", () => {
    const env = createRichEnv();
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, makePack(makeCanonicalL2Rules())], env);
    const compiled = compilePlainEnglishGoal({
      text: "On Catalog, search for 'symbolic agent' in All fields, sort the results by Submission date (newest first), and extract the records as a table with columns id, title, and submittedDate.",
      kb: compilerKb
    });
    expect(compiled.ok, compiled.ok ? "ok" : `${compiled.code}: ${compiled.reason}`).toBe(true);
    if (!compiled.ok) return;

    const views: Record<string, EnvironmentView> = {
      start: {
        settled: true,
        context: { screen: "home" },
        nodes: [
          { ref: "search-box", attributes: { kind: "field[search]", label: "Query", value: "" }, actions: ["type"] },
          { ref: "search-go", attributes: { kind: "button", label: "Search" }, actions: ["activate"] }
        ]
      },
      typed: {
        settled: true,
        context: { screen: "home" },
        nodes: [
          { ref: "search-box", attributes: { kind: "field[search]", label: "Query", value: "symbolic agent" }, actions: ["type"] },
          { ref: "search-go", attributes: { kind: "button", label: "Search" }, actions: ["activate"] }
        ]
      },
      results: {
        settled: true,
        context: { screen: "results" },
        nodes: [
          { ref: "state-marker", attributes: { status: "search_results", label: "Search results" }, actions: [] },
          {
            ref: "sort-sel",
            attributes: {
              kind: "select",
              label: "Sort by",
              options: ["Relevance", "Submission date (newest first)", "Submission date (oldest first)"],
              value: "Relevance"
            },
            actions: ["select"]
          }
        ]
      },
      sorted: {
        settled: true,
        context: { screen: "sorted" },
        nodes: [
          { ref: "sorted-marker", attributes: { status: "sorted_results", label: "Sorted" }, actions: [] },
          { ref: "records-grid", attributes: { role: "grid", label: "Results", rowCount: 2 }, actions: ["read_list"] }
        ]
      }
    };

    let current = "start";
    const trace: string[] = [];
    const run = runSymbolicBenchmarkLoop({
      environment: env,
      kb,
      goal: compiled.goal,
      maxCycleSafeSteps: 8,
      world: {
        currentView: () => views[current]!,
        perform: (action, params) => {
          trace.push(`${action}:${String(params.target ?? "")}:${String(params.option ?? params.text ?? "")}`);
          if (action === "type" && params.target === "search-box") {
            current = "typed";
            return { ok: true };
          }
          if (action === "activate" && params.target === "search-go") {
            current = "results";
            return { ok: true };
          }
          if (action === "select" && params.target === "sort-sel") {
            expect(params.option).toBe("Submission date (newest first)");
            current = "sorted";
            return { ok: true };
          }
          if (action === "read_list" && params.target === "records-grid") {
            return {
              ok: true,
              data: {
                rows: [{ id: "p1", title: "Symbolic Agent", submittedDate: "2026-12-01" }],
                coverage: { more: false }
              }
            };
          }
          return { ok: false, error: `Unexpected ${action}` };
        }
      }
    });

    expect(run.status).toBe("achieved");
    expect(trace).toEqual([
      "type:search-box:symbolic agent",
      "activate:search-go:",
      "select:sort-sel:Submission date (newest first)",
      "read_list:records-grid:"
    ]);
    expect([...(run.trackingState?.latchedStepIndices ?? [])].sort()).toEqual([0, 1, 2]);
  });

  it("compiles nav + extract and search + open-named-target directly against navCategory and targetQuery L2 rules", () => {
    const env = createRichEnv();
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, makePack(makeCanonicalL2Rules())], env);

    const navCompiled = compilePlainEnglishGoal({
      text: "On Demo, open the 'show' (Show Feed) section from the top navigation and extract records as a table with columns title and points.",
      kb: compilerKb
    });
    expect(navCompiled.ok).toBe(true);
    if (!navCompiled.ok) return;

    let navKey = "home";
    const navRun = runSymbolicBenchmarkLoop({
      environment: env,
      kb,
      goal: navCompiled.goal,
      maxCycleSafeSteps: 6,
      world: {
        currentView: () =>
          navKey === "home"
            ? {
                settled: true,
                context: { screen: "home" },
                nodes: [{ ref: "nav-show", attributes: { kind: "nav_item", label: "show" }, actions: ["activate"] }]
              }
            : {
                settled: true,
                context: { screen: "show" },
                nodes: [
                  { ref: "show-flag", attributes: { status: "show", label: "Show" }, actions: [] },
                  { ref: "list-show", attributes: { role: "grid", label: "Posts", rowCount: 1 }, actions: ["read_list"] }
                ]
              },
        perform: (action, params) => {
          if (action === "activate" && params.target === "nav-show") {
            navKey = "show";
            return { ok: true };
          }
          if (action === "read_list" && params.target === "list-show") {
            return { ok: true, data: { rows: [{ title: "Item A", points: 42 }], coverage: { more: false } } };
          }
          return { ok: false, error: `Unexpected ${action}:${String(params.target ?? "")}` };
        }
      }
    });
    expect(navRun.status).toBe("achieved");
    expect(navRun.steps[0]?.decision.proofTree.winner?.ruleId).toBe("l2.trans.click-nav-category");

    const wikiCompiled = compilePlainEnglishGoal({
      text: "On Encyclopedia, search for 'Apollo program', open the Apollo program article, and return entries as a table with columns mission and duration.",
      kb: compilerKb
    });
    expect(wikiCompiled.ok).toBe(true);
    if (!wikiCompiled.ok) return;

    let wikiKey = "search";
    const wikiTrace: string[] = [];
    const wikiRun = runSymbolicBenchmarkLoop({
      environment: env,
      kb,
      goal: wikiCompiled.goal,
      maxCycleSafeSteps: 8,
      world: {
        currentView: () => {
          if (wikiKey === "search") {
            return {
              settled: true,
              context: { screen: "results" },
              nodes: [
                { ref: "sr-flag", attributes: { status: "search_results", label: "Search results" }, actions: [] },
                { ref: "open-apollo", attributes: { kind: "item", label: "Apollo program" }, actions: ["activate"] },
                { ref: "open-other", attributes: { kind: "item", label: "Apollo program in fiction" }, actions: ["activate"] }
              ]
            };
          }
          return {
            settled: true,
            context: { screen: "article" },
            nodes: [
              { ref: "art-flag", attributes: { status: "apollo_program", label: "Apollo program" }, actions: [] },
              { ref: "tbl", attributes: { role: "grid", label: "Missions", rowCount: 1 }, actions: ["read_list"] }
            ]
          };
        },
        perform: (action, params) => {
          wikiTrace.push(`${action}:${String(params.target ?? "")}`);
          if (action === "activate" && params.target === "open-apollo") {
            wikiKey = "article";
            return { ok: true };
          }
          if (action === "read_list" && params.target === "tbl") {
            return { ok: true, data: { rows: [{ mission: "Apollo 11", duration: "8d" }], coverage: { more: false } } };
          }
          return { ok: false, error: `Unexpected ${action}:${String(params.target ?? "")}` };
        }
      }
    });
    expect(wikiRun.status).toBe("achieved");
    expect(wikiTrace).toEqual(["activate:open-apollo", "read_list:tbl"]);
  });

  it("collects for_each items from workingMemory grid fallback, binds targetQuery & returnToList, and matches text attribute", () => {
    const env = createRichEnv();
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, makePack(makeCanonicalL2Rules())], env);

    const indexView: EnvironmentView = {
      settled: true,
      context: { screen: "index" },
      nodes: [makeMethodsGridNode()]
    };
    const makeDetail = (id: string, summary: string): EnvironmentView => ({
      settled: true,
      context: { screen: `detail_${id}` },
      nodes: [
        { ref: `detail-${id}`, attributes: { role: "grid", label: summary, rowCount: 1 }, actions: ["read_list"] }
      ]
    });

    let activeView = indexView;
    const actions: string[] = [];
    const run = runSymbolicBenchmarkLoop({
      environment: env,
      kb,
      maxCycleSafeSteps: 10,
      goal: {
        id: "drill-wm-fallback",
        kind: "for_each",
        source: { id: "src", kind: "extract_data", fields: ["id", "title"], extraction: { rowLimit: 2 } },
        limit: 2,
        itemGoal: { id: "item", kind: "extract_data", fields: ["method", "summary", "url"] },
        returnToSource: true
      },
      world: {
        currentView: () => activeView,
        perform: (action, params) => {
          actions.push(`${action}:${String(params.target ?? params.key ?? "")}`);
          if (action === "activate" && params.target === "r1-c2") {
            activeView = makeDetail("m-at", "at summary");
            return { ok: true };
          }
          if (action === "activate" && params.target === "r2-c2") {
            activeView = makeDetail("m-map", "map summary");
            return { ok: true };
          }
          if (action === "read_list" && params.target === "detail-m-at") {
            return { ok: true, data: { rows: [{ method: "at", summary: "Returns element at index", url: "/at" }], coverage: { more: false } } };
          }
          if (action === "read_list" && params.target === "detail-m-map") {
            return { ok: true, data: { rows: [{ method: "map", summary: "Maps elements", url: "/map" }], coverage: { more: false } } };
          }
          if (action === "press_key" && params.key === "Escape") {
            activeView = indexView;
            return { ok: true };
          }
          return { ok: false, error: `Unexpected ${action}:${String(params.target ?? "")}` };
        }
      }
    });

    expect(run.status).toBe("achieved");
    expect(actions).toEqual([
      "activate:r1-c2",
      "read_list:detail-m-at",
      "press_key:Escape",
      "activate:r2-c2",
      "read_list:detail-m-map",
      "press_key:Escape"
    ]);
  });

  it("does not reject read_list container candidates on extract_data goals with row-level matches_concept constraints", () => {
    const env = createRichEnv();
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, makePack(makeCanonicalL2Rules())], env);

    const view: EnvironmentView = {
      settled: true,
      context: { screen: "article" },
      nodes: [
        {
          ref: "mission-summary",
          attributes: { role: "grid", label: "Mission summary", rowCount: 11 },
          actions: ["read_list"]
        }
      ]
    };

    const goal: ExtractDataGoalSpec = {
      id: "extract-moon-landings",
      kind: "extract_data",
      fields: ["mission", "label", "outcome"],
      constraints: [
        {
          field: "label",
          operator: "matches_concept",
          value: lit("landed on the Moon")
        }
      ]
    };

    const workingMemory = ingestEnvironmentView({
      environment: env,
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

    const decision = decideNextSymbolicStep({
      kb,
      environment: env,
      workingMemory,
      inferenceState,
      goal,
      nowMs: 1_000
    });

    expect(decision.status).toBe("act");
    expect(decision.action?.action).toBe("read_list");
    expect(workingMemory.resolveRef(decision.action!.targetNodeId!)).toBe("mission-summary");
    expect(
      decision.proofTree.runnerUps.some(
        (runnerUp) =>
          runnerUp.ruleId === "l2.trans.read-list-extract" &&
          runnerUp.reason === "precondition_false"
      )
    ).toBe(false);

    const payload = {
      rows: [
        { mission: "Apollo 8", label: "Crewed lunar orbital flight", outcome: "Success" },
        { mission: "Apollo 11", label: "First crewed mission that landed on the Moon", outcome: "Success" },
        { mission: "Apollo 12", label: "Second mission that landed on the Moon", outcome: "Success" }
      ],
      coverage: { more: false }
    };

    const run = runSymbolicBenchmarkLoop({
      environment: env,
      kb,
      goal,
      maxCycleSafeSteps: 4,
      world: {
        currentView: () => view,
        perform: (action, params) => {
          if (action === "read_list" && params.target === "mission-summary") {
            return { ok: true, data: payload };
          }
          return { ok: false, error: `Unexpected ${action}:${String(params.target ?? "")}` };
        }
      }
    });

    expect(run.status).toBe("achieved");
    const shaped = extractAndShapeRecords({
      goal,
      payloads: [payload],
      inferenceState,
      workingMemory
    });
    expect(shaped.filteredRows).toHaveLength(2);
    expect(shaped.filteredRows.map((row) => row.mission)).toEqual(["Apollo 11", "Apollo 12"]);
  });

  it("advances to open_next_item without double-returning when origin stateSignature drifts but context matches", () => {
    const env = createRichEnv();
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, makePack(makeCanonicalL2Rules())], env);

    const makeIndexView = (dynamicCounter: string, route: string): EnvironmentView => ({
      settled: true,
      context: { route, title: "Array Reference" },
      nodes: [
        { ref: "dynamic-badge", attributes: { kind: "text", label: dynamicCounter }, actions: [] },
        makeMethodsGridNode()
      ]
    });

    const makeDetailView = (id: string, summary: string): EnvironmentView => ({
      settled: true,
      context: { route: `/docs/Array/${id}`, title: `Array.${id}` },
      nodes: [
        { ref: `detail-${id}`, attributes: { role: "grid", label: summary, rowCount: 1 }, actions: ["read_list"] }
      ]
    });

    const drillGoal = {
      id: "drill-origin-drift",
      kind: "for_each" as const,
      source: { id: "src", kind: "extract_data" as const, fields: ["id", "title"], extraction: { rowLimit: 2 } },
      limit: 2,
      itemGoal: { id: "item", kind: "extract_data" as const, fields: ["method", "summary"] },
      returnToSource: true
    };

    // 1. Direct decideNextSymbolicStep check: after return, stateSignature differs from
    // activeItemOriginSignature, while canonical context matches (even with a trailing #section).
    const initialOriginWm = ingestEnvironmentView({
      environment: env,
      view: makeIndexView("counter-0", "/docs/Array"),
      lexicon: kb.lexicon,
      viewSequence: 0,
      observedAtMs: 1_000
    });
    const initialDecision = decideNextSymbolicStep({
      kb,
      environment: env,
      workingMemory: initialOriginWm,
      inferenceState: runStratifiedInference({ kb, workingMemory: initialOriginWm }),
      goal: drillGoal,
      nowMs: 1_000
    });
    expect(initialDecision.status).toBe("act");
    expect(initialDecision.forEachAction).toBe("open_next_item");
    expect(initialDecision.forEachUpdate?.activeItemOriginContextKey).toBeDefined();

    const driftedOriginWm = ingestEnvironmentView({
      environment: env,
      view: makeIndexView("counter-1-drifted", "/docs/Array#methods"),
      lexicon: kb.lexicon,
      viewSequence: 3,
      observedAtMs: 4_000
    });
    expect(driftedOriginWm.stateSignature).not.toBe(initialOriginWm.stateSignature);

    const afterReturnDecision = decideNextSymbolicStep({
      kb,
      environment: env,
      workingMemory: driftedOriginWm,
      inferenceState: runStratifiedInference({ kb, workingMemory: driftedOriginWm }),
      goal: drillGoal,
      trackingState: {
        visitedItemIds: new Set(["m-at"]),
        activeItemOriginSignature: initialOriginWm.stateSignature,
        ...(initialDecision.forEachUpdate?.activeItemOriginContextKey !== undefined
          ? { activeItemOriginContextKey: initialDecision.forEachUpdate.activeItemOriginContextKey }
          : {}),
        sourceDataEndIndex: 0
      },
      nowMs: 4_000
    });
    expect(afterReturnDecision.status).toBe("act");
    expect(afterReturnDecision.forEachAction).toBe("open_next_item");
    expect(afterReturnDecision.action?.action).toBe("activate");
    expect(driftedOriginWm.resolveRef(afterReturnDecision.action!.targetNodeId!)).toBe("r2-c2");

    // 2. Full closed-loop benchmark run: every return mutates a dynamic node so stateSignature
    // drifts each time; must never issue a second consecutive return action.
    let returnCount = 0;
    let activeView: EnvironmentView = makeIndexView("counter-0", "/docs/Array");
    const actions: string[] = [];
    const run = runSymbolicBenchmarkLoop({
      environment: env,
      kb,
      maxCycleSafeSteps: 10,
      goal: drillGoal,
      world: {
        currentView: () => activeView,
        perform: (action, params) => {
          actions.push(`${action}:${String(params.target ?? params.key ?? "")}`);
          if (action === "activate" && params.target === "r1-c2") {
            activeView = makeDetailView("m-at", "at summary");
            return { ok: true };
          }
          if (action === "activate" && params.target === "r2-c2") {
            activeView = makeDetailView("m-map", "map summary");
            return { ok: true };
          }
          if (action === "read_list" && params.target === "detail-m-at") {
            return { ok: true, data: { rows: [{ method: "at", summary: "Returns element" }], coverage: { more: false } } };
          }
          if (action === "read_list" && params.target === "detail-m-map") {
            return { ok: true, data: { rows: [{ method: "map", summary: "Maps elements" }], coverage: { more: false } } };
          }
          if (action === "press_key" && params.key === "Escape") {
            returnCount += 1;
            activeView = makeIndexView(`counter-${String(returnCount)}-drifted`, `/docs/Array#ret${String(returnCount)}`);
            return { ok: true };
          }
          return { ok: false, error: `Unexpected ${action}:${String(params.target ?? "")}` };
        }
      }
    });

    expect(run.status).toBe("achieved");
    expect(returnCount).toBe(2);
    expect(actions).toEqual([
      "activate:r1-c2",
      "read_list:detail-m-at",
      "press_key:Escape",
      "activate:r2-c2",
      "read_list:detail-m-map",
      "press_key:Escape"
    ]);
  });

  it("extracts for_each detail view summary without calling read_list on unrelated tables and returns via back()", () => {
    const baseEnv = createRichEnv();
    const env = { ...baseEnv, actions: { ...baseEnv.actions, back: { description: "Go back.", params: z.object({}), returns: "view" as const } } };
    const rules = [
      ...makeCanonicalL2Rules().filter((r) => r.id !== "l2.trans.navigate-back-after-read"),
      makeTrans("l2.trans.back-to-source", [clause(atom("input_binding", lit("returnToList"), lit(true))), clause(atom("node_present", v("n", "nodeId")))], "back", undefined, "read_only", { supportCount: 25 })
    ];
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, makePack(rules)], env);
    const indexView: EnvironmentView = {
      settled: true,
      context: { url: "https://docs.example/Array", title: "Array" },
      nodes: [makeMethodsGridNode("Array.prototype.at()", "Array.prototype.map()")]
    };
    const makeDetail = (heading: string, prose: string, url: string): EnvironmentView => ({
      settled: true,
      context: { url, title: `${heading} - Docs` },
      nodes: [
        { ref: "skip", attributes: { kind: "text", text: "Skip to main content of this documentation view" }, actions: [] },
        { ref: "page-h1", attributes: { kind: "h1", text: heading }, actions: [] },
        { ref: "intro-p", attributes: { kind: "paragraph", text: prose }, actions: [] },
        { ref: "specs-tbl", attributes: { role: "grid", label: "Specifications", rowCount: 2 }, actions: ["read_list"] }
      ]
    });
    let activeView = indexView;
    const actions: string[] = [];
    const run = runSymbolicBenchmarkLoop({
      environment: env,
      kb,
      maxCycleSafeSteps: 10,
      goal: {
        id: "drill-view-summary",
        kind: "for_each",
        limit: 2,
        returnToSource: true,
        source: { id: "src", kind: "extract_data", fields: ["id", "title"], extraction: { rowLimit: 2 } },
        itemGoal: { id: "item", kind: "extract_data", fields: ["method", "summary", "url"] }
      },
      world: {
        currentView: () => activeView,
        perform: (action, params) => {
          actions.push(`${action}:${String(params.target ?? "")}`);
          if (action === "activate" && params.target === "r1-c2") {
            activeView = makeDetail(
              "Array.prototype.at()",
              "The at() method returns the item at that index.",
              "https://docs.example/Array/at"
            );
            return { ok: true };
          }
          if (action === "activate" && params.target === "r2-c2") {
            activeView = makeDetail(
              "Array.prototype.map()",
              "The map() method creates a new array with callback results.",
              "https://docs.example/Array/map"
            );
            return { ok: true };
          }
          if (action === "back") {
            activeView = indexView;
            return { ok: true };
          }
          return { ok: false, error: `Unexpected ${action}:${String(params.target ?? "")}` };
        }
      }
    });
    expect(run.status).toBe("achieved");
    expect(actions).toEqual(["activate:r1-c2", "back:", "activate:r2-c2", "back:"]);
    expect(run.trackingState?.forEachResults).toEqual([
      { itemId: "m-at", data: [{ method: "Array.prototype.at()", summary: "The at() method returns the item at that index.", url: "https://docs.example/Array/at" }] },
      { itemId: "m-map", data: [{ method: "Array.prototype.map()", summary: "The map() method creates a new array with callback results.", url: "https://docs.example/Array/map" }] }
    ]);
  });
});
