import { describe, expect, it } from "vitest";
import type { GoalSpec } from "@fluxiq/contracts/connections";
import type { JsonObject } from "@fluxiq/contracts/core";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { runSymbolicFluxNode } from "../../adapter/index.ts";
import { replayCompiledSymbolicFlow } from "../../flow-compiler/index.ts";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { shapeSymbolicRunOutputs } from "../index.ts";
import {
  atom,
  clause,
  createRichEnv,
  lit,
  makeOfflineVerifier,
  makePack,
  makeTrans,
  v
} from "./end-to-end-fixture.ts";

describe("Iteration 3 end-to-end symbolic planner, extraction, and offline replay hardening", () => {
  it("runs nav-click (exact label match over substrings) + 2-page read_list (beats nav/sponsor lists) + next_page + numeric filter + projection + offline verify + Attempt-2 replay", async () => {
    const env = createRichEnv();
    const kb = compileKnowledgeBase(
      [
        FLUXIQ_GLOBAL_MODEL_V0,
        makePack([
          makeTrans(
            "l2.nav-section",
            [
              clause(atom("active_goal_kind", lit("achieve_facts"))),
              clause(atom("input_binding", lit("targetSection"), v("sec", "string"))),
              clause(atom("matches_query", v("ctrl", "nodeId"), v("sec", "string"))),
              clause(atom("offers_action", v("ctrl", "nodeId"), lit("activate")))
            ],
            "activate",
            v("ctrl", "nodeId"),
            "read_only",
            { expect: [{ kind: "context_changed", field: "section", expectedValue: lit("show") }] }
          ),
          makeTrans(
            "l2.read-list",
            [
              clause(atom("active_goal_kind", lit("extract_data"))),
              clause(atom("offers_action", v("list", "nodeId"), lit("read_list")))
            ],
            "read_list",
            v("list", "nodeId"),
            "read_only",
            // Intentionally higher supportCount than next-batch to prove
            // alreadyReadThisView still prefers next_batch over secondary nav/sponsor lists.
            { supportCount: 20 }
          ),
          makeTrans(
            "l2.next-page",
            [
              clause(atom("active_goal_kind", lit("extract_data"))),
              clause(atom("phrase_concept", v("ctrl", "nodeId"), lit("next_batch"), lit("neutral"))),
              clause(atom("offers_action", v("ctrl", "nodeId"), lit("activate")))
            ],
            "activate",
            v("ctrl", "nodeId"),
            "read_only",
            { supportCount: 2 }
          )
        ])
      ],
      env
    );

    const makeListPage = (pageNum: number): EnvironmentView => ({
      settled: true,
      context: { screen: `show_page_${String(pageNum)}`, section: "show" },
      nodes: [
        { ref: `aaa-nav-${String(pageNum)}`, attributes: { role: "nav", label: "Top Nav", rowCount: 3 }, actions: ["read_list"] },
        { ref: `bbb-sponsor-${String(pageNum)}`, attributes: { role: "list", label: "Sponsors", rowCount: 2 }, actions: ["read_list"] },
        { ref: `zzz-results-${String(pageNum)}`, attributes: { role: "grid", label: "Show Feed Submissions", rowCount: 20 }, actions: ["read_list"] },
        { ref: `next-${String(pageNum)}`, attributes: { role: "control", label: "More" }, actions: ["activate"] }
      ]
    });

    const homeView: EnvironmentView = {
      settled: true,
      context: { screen: "home" },
      nodes: [
        { ref: "aaa-showroom", attributes: { role: "link", label: "Showroom" }, actions: ["activate"] },
        { ref: "bbb-show-para", attributes: { role: "paragraph", label: "Show" }, actions: ["activate"] },
        { ref: "zzz-show-link", attributes: { role: "link", label: "Show" }, actions: ["activate"] },
        { ref: "ccc-show-archive", attributes: { role: "link", label: "Show archived releases" }, actions: ["activate"] }
      ]
    };

    const page1Data: JsonObject = {
      columns: [
        { id: "c1", label: "title" },
        { id: "c2", label: "author" },
        { id: "c3", label: "points" },
        { id: "c4", label: "comments" }
      ],
      rows: [
        { c1: "Show: Local Engine", c2: "ada", c3: "84 points", c4: "12 comments" },
        { c1: "Show: Low Score", c2: "bob", c3: "5 points", c4: "1 comment" },
        { c1: "Show: Graph Runtime", c2: "carol", c3: "120 points", c4: "33 comments" }
      ],
      coverage: { more: true }
    };
    const page2Data: JsonObject = {
      rows: [
        { title: "Show: Local Engine", author: "ADA", score: "84 points", comments: "12 comments" },
        { title: "Show: Symbolic Compiler", author: "dave", points: 45, comments: "9 comments" }
      ],
      coverage: { more: true }
    };

    let currentView = homeView;
    const dispatched: string[] = [];
    const verifier = makeOfflineVerifier(env, "nav-2page-extract");

    const goal: GoalSpec = {
      id: "show-2pages-filtered",
      kind: "sequence",
      steps: [
        {
          id: "step-nav-show",
          kind: "achieve_facts",
          facts: [clause(atom("view_context", lit("section"), lit("show")))],
          inputBindings: { targetSection: "show" }
        },
        {
          id: "step-extract-show",
          kind: "extract_data",
          fields: ["title", "author", "points", "comments"],
          filter: {
            kind: "predicate",
            field: "points",
            operator: "gte",
            value: lit(20)
          },
          extraction: {
            sourceHint: "Show Feed",
            batchLimit: 2,
            dedupeBy: ["title", "author"]
          }
        }
      ]
    };

    const run1 = await runSymbolicFluxNode({
      environment: env,
      kb,
      goal,
      options: { reasoner: "symbolic", recordings: true, offlineEngine: true, teacherOnGap: "off" },
      getView: () => currentView,
      dispatch: (req) => {
        dispatched.push(`${req.action}:${String(req.targetRef ?? "")}`);
        if (req.targetRef === "zzz-show-link") {
          currentView = makeListPage(1);
          return { ok: true, view: currentView };
        }
        if (req.targetRef === "zzz-results-1") {
          return { ok: true, view: currentView, data: page1Data };
        }
        if (req.targetRef === "next-1") {
          currentView = makeListPage(2);
          return { ok: true, view: currentView };
        }
        if (req.targetRef === "zzz-results-2") {
          return { ok: true, view: currentView, data: page2Data };
        }
        return { ok: false, error: `Unexpected dispatch ${req.action}:${String(req.targetRef ?? "")}` };
      },
      verifyOffline: verifier.verifyOffline
    });

    expect(run1.status).toBe("achieved");
    expect(run1.offline.status).toBe("verified");
    expect(dispatched).toEqual([
      "activate:zzz-show-link",
      "read_list:zzz-results-1",
      "activate:next-1",
      "read_list:zzz-results-2"
    ]);

    const shaped = shapeSymbolicRunOutputs(run1.dataReturned, { goal, kb });
    expect(shaped).toEqual({
      columns: ["title", "author", "points", "comments"],
      rows: [
        { title: "Show: Local Engine", author: "ada", points: "84 points", comments: "12 comments" },
        { title: "Show: Graph Runtime", author: "carol", points: "120 points", comments: "33 comments" },
        { title: "Show: Symbolic Compiler", author: "dave", points: 45, comments: "9 comments" }
      ],
      totalRows: 3,
      rawRecordCount: 5,
      dedupedRemoved: 1,
      batchesRead: 2
    });

    // Attempt-2 native replay via compiled flow with 0 reasoning decisions!
    const compiled = verifier.getCompiledFlow()!;
    let replayView = homeView;
    const replayRun = await runSymbolicFluxNode({
      environment: env,
      kb,
      goal,
      options: { reasoner: "symbolic", offlineEngine: true },
      getView: () => replayView,
      dispatch: () => {
        throw new Error("Replay fast path must not re-dispatch through symbolic loop");
      },
      savedReplay: {
        replay: async () => {
          const replayed = await replayCompiledSymbolicFlow({
            flow: compiled,
            environment: env,
            allowLasting: false,
            captureView: () => replayView,
            dispatch: (call) => {
              if (call.params.target === "zzz-show-link") {
                replayView = makeListPage(1);
                return { ok: true, view: replayView };
              }
              if (call.params.target === "zzz-results-1") {
                return { ok: true, view: replayView, data: page1Data };
              }
              if (call.params.target === "next-1") {
                replayView = makeListPage(2);
                return { ok: true, view: replayView };
              }
              if (call.params.target === "zzz-results-2") {
                return { ok: true, view: replayView, data: page2Data };
              }
              return { ok: false, error: `Unexpected replay ${call.action}` };
            }
          });
          return replayed.ok && replayed.status === "completed"
            ? { ok: true, dataReturned: replayed.dataReturned, ...(replayed.finalView !== undefined ? { finalView: replayed.finalView } : {}) }
            : { ok: false, reason: replayed.error ?? replayed.status };
        }
      }
    });
    expect(replayRun.status).toBe("achieved");
    expect(replayRun.path).toBe("replayed");
    expect(replayRun.reasoningDecisions).toBe(0);
    expect(replayRun.llmCalls).toBe(0);
    expect(shapeSymbolicRunOutputs(replayRun.dataReturned, { goal, kb })).toEqual(shaped);
  });

  it("executes search type + press_key Enter + select fuzzy option label (choosing right dropdown) + 2-page extract_data + offline verify", async () => {
    const env = createRichEnv();
    const kb = compileKnowledgeBase(
      [
        FLUXIQ_GLOBAL_MODEL_V0,
        makePack([
          makeTrans(
            "l2.type-search",
            [
              clause(atom("active_goal_kind", lit("achieve_facts"))),
              clause(atom("node_attr", v("field", "nodeId"), lit("kind"), lit("field[search]"))),
              clause(atom("node_attr", v("field", "nodeId"), lit("status"), lit("empty"))),
              clause(atom("input_binding", lit("targetQuery"), v("q", "string"))),
              clause(atom("offers_action", v("field", "nodeId"), lit("type")))
            ],
            "type",
            v("field", "nodeId"),
            "reversible",
            { params: { text: v("q", "string") } }
          ),
          makeTrans(
            "l2.submit-enter",
            [
              clause(atom("active_goal_kind", lit("achieve_facts"))),
              clause(atom("node_attr", v("field", "nodeId"), lit("kind"), lit("field[search]"))),
              clause(atom("node_attr", v("field", "nodeId"), lit("status"), lit("entered")))
            ],
            "press_key",
            undefined,
            "read_only",
            { params: { key: lit("Enter") } }
          ),
          makeTrans(
            "l2.select-sort",
            [
              clause(atom("active_goal_kind", lit("achieve_facts"))),
              clause(atom("node_attr", v("ctrl", "nodeId"), lit("kind"), lit("field[select]"))),
              clause(atom("input_binding", lit("sortOption"), v("opt", "string"))),
              clause(atom("offers_action", v("ctrl", "nodeId"), lit("select")))
            ],
            "select",
            v("ctrl", "nodeId"),
            "read_only",
            { params: { value: v("opt", "string") } }
          ),
          makeTrans(
            "l2.read-list",
            [
              clause(atom("active_goal_kind", lit("extract_data"))),
              clause(atom("offers_action", v("list", "nodeId"), lit("read_list")))
            ],
            "read_list",
            v("list", "nodeId"),
            "read_only",
            { supportCount: 15 }
          ),
          makeTrans(
            "l2.next-page",
            [
              clause(atom("active_goal_kind", lit("extract_data"))),
              clause(atom("phrase_concept", v("ctrl", "nodeId"), lit("next_batch"), lit("neutral"))),
              clause(atom("offers_action", v("ctrl", "nodeId"), lit("activate")))
            ],
            "activate",
            v("ctrl", "nodeId"),
            "read_only",
            { supportCount: 5 }
          )
        ])
      ],
      env
    );

    const makeResultsView = (pageNum: number, sortedValue: string): EnvironmentView => ({
      settled: true,
      context: { screen: "search_results", page: String(pageNum), sorted: sortedValue },
      nodes: [
        {
          ref: "aaa-lang-filter",
          attributes: {
            kind: "field[select]",
            label: "Category",
            options: ["All", "CS", "Math"]
          },
          actions: ["select"]
        },
        {
          ref: "zzz-sort-dropdown",
          attributes: {
            kind: "field[select]",
            label: "Sort order",
            options: [
              "Relevance",
              "Submission date (newest first)",
              "Announcement date (newest first)"
            ],
            value: sortedValue
          },
          actions: ["select"]
        },
        {
          ref: `results-grid-${String(pageNum)}`,
          attributes: { role: "grid", label: "Papers", rowCount: 15 },
          actions: ["read_list"]
        },
        {
          ref: `next-page-${String(pageNum)}`,
          attributes: { role: "control", label: "More" },
          actions: ["activate"]
        }
      ]
    });

    const startView: EnvironmentView = {
      settled: true,
      context: { screen: "home" },
      nodes: [
        {
          ref: "search-input",
          attributes: { kind: "field[search]", label: "Query", status: "empty" },
          actions: ["type"]
        }
      ]
    };
    const typedView: EnvironmentView = {
      settled: true,
      context: { screen: "home" },
      nodes: [
        {
          ref: "search-input",
          attributes: { kind: "field[search]", label: "Query", status: "entered", value: "symbolic" },
          actions: ["type"]
        }
      ]
    };

    let currentView = startView;
    const dispatched: { readonly action: string; readonly target?: string; readonly params: JsonObject }[] = [];
    const verifier = makeOfflineVerifier(env, "search-sort-2pages");

    const goal: GoalSpec = {
      id: "search-sort-extract-2",
      kind: "sequence",
      steps: [
        {
          id: "step-search",
          kind: "achieve_facts",
          facts: [clause(atom("view_context", lit("screen"), lit("search_results")))],
          inputBindings: { targetQuery: "symbolic" }
        },
        {
          id: "step-sort",
          kind: "achieve_facts",
          facts: [clause(atom("view_context", lit("sorted"), lit("newest")))],
          inputBindings: { sortOption: "submission newest" }
        },
        {
          id: "step-extract",
          kind: "extract_data",
          fields: ["title", "date"],
          extraction: { batchLimit: 2 }
        }
      ]
    };

    const outcome = await runSymbolicFluxNode({
      environment: env,
      kb,
      goal,
      options: { reasoner: "symbolic", recordings: true, offlineEngine: true, teacherOnGap: "off" },
      getView: () => currentView,
      dispatch: (req) => {
        dispatched.push({
          action: req.action,
          ...(req.targetRef !== undefined ? { target: req.targetRef } : {}),
          params: req.params
        });
        if (req.action === "type" && req.targetRef === "search-input" && req.params.text === "symbolic") {
          currentView = typedView;
          return { ok: true, view: currentView };
        }
        if (req.action === "press_key" && req.params.key === "Enter") {
          currentView = makeResultsView(1, "default");
          return { ok: true, view: currentView };
        }
        if (req.action === "select" && req.targetRef === "zzz-sort-dropdown") {
          expect(req.params.value).toBe("Submission date (newest first)");
          currentView = makeResultsView(1, "newest");
          return { ok: true, view: currentView };
        }
        if (req.action === "read_list" && req.targetRef === "results-grid-1") {
          return {
            ok: true,
            view: currentView,
            data: { rows: [{ title: "Paper 1", date: "2026-12-02" }], coverage: { more: true } }
          };
        }
        if (req.action === "activate" && req.targetRef === "next-page-1") {
          currentView = makeResultsView(2, "newest");
          return { ok: true, view: currentView };
        }
        if (req.action === "read_list" && req.targetRef === "results-grid-2") {
          return {
            ok: true,
            view: currentView,
            data: { rows: [{ title: "Paper 2", date: "2026-12-01" }], coverage: { more: true } }
          };
        }
        return { ok: false, error: `Unexpected ${req.action}:${String(req.targetRef ?? "")}` };
      },
      verifyOffline: verifier.verifyOffline
    });

    expect(outcome.status).toBe("achieved");
    expect(outcome.offline.status).toBe("verified");
    expect(dispatched.map((d) => `${d.action}:${d.target ?? String(d.params.key ?? "")}`)).toEqual([
      "type:search-input",
      "press_key:Enter",
      "select:zzz-sort-dropdown",
      "read_list:results-grid-1",
      "activate:next-page-1",
      "read_list:results-grid-2"
    ]);
    expect(shapeSymbolicRunOutputs(outcome.dataReturned, { goal, kb })).toEqual({
      columns: ["title", "date"],
      rows: [
        { title: "Paper 1", date: "2026-12-02" },
        { title: "Paper 2", date: "2026-12-01" }
      ],
      totalRows: 2,
      rawRecordCount: 2,
      dedupedRemoved: 0,
      batchesRead: 2
    });
  });

  it("completes for_each top-2 drill-down when itemGoal specifies batchLimit: 1, merges source+detail columns, and verifies offline", async () => {
    const env = createRichEnv();
    const kb = compileKnowledgeBase(
      [
        FLUXIQ_GLOBAL_MODEL_V0,
        makePack([
          makeTrans(
            "l2.read-source",
            [clause(atom("active_goal_kind", lit("extract_data"))), clause(atom("offers_action", v("list", "nodeId"), lit("read_list")))],
            "read_list",
            v("list", "nodeId"),
            "read_only"
          ),
          makeTrans(
            "l2.open-item",
            [
              clause(atom("active_goal_kind", lit("for_each"))),
              clause(atom("node_attr", v("item", "nodeId"), lit("role"), lit("item"))),
              clause(atom("offers_action", v("item", "nodeId"), lit("activate")))
            ],
            "activate",
            v("item", "nodeId"),
            "read_only"
          ),
          makeTrans(
            "l2.go-back",
            [
              clause(atom("active_goal_kind", lit("for_each"))),
              clause(atom("phrase_concept", v("ctrl", "nodeId"), lit("previous_batch"), lit("neutral"))),
              clause(atom("offers_action", v("ctrl", "nodeId"), lit("activate")))
            ],
            "activate",
            v("ctrl", "nodeId"),
            "read_only"
          )
        ])
      ],
      env
    );

    const indexView: EnvironmentView = {
      settled: true,
      context: { screen: "index" },
      nodes: [
        { ref: "src-list", attributes: { role: "grid", label: "Items", rowCount: 3 }, actions: ["read_list"] },
        { ref: "item-one", attributes: { role: "item", itemId: "item-1", label: "Alpha Spec" }, actions: ["activate"] },
        { ref: "item-two", attributes: { role: "item", itemId: "item-2", label: "Beta Spec" }, actions: ["activate"] }
      ]
    };
    const makeDetailView = (id: string, heading: string): EnvironmentView => ({
      settled: true,
      context: { screen: `detail_${id}` },
      nodes: [
        { ref: `detail-card-${id}`, attributes: { role: "grid", label: heading, rowCount: 1 }, actions: ["read_list"] },
        { ref: "back-btn", attributes: { role: "control", label: "Back" }, actions: ["activate"] }
      ]
    });

    let currentView = indexView;
    let activeId = "";
    const trace: string[] = [];
    const verifier = makeOfflineVerifier(env, "for-each-top2");

    const goal: GoalSpec = {
      id: "for-each-top2-with-batchlimit",
      kind: "for_each",
      source: {
        id: "fe-source",
        kind: "extract_data",
        fields: ["id", "label"],
        extraction: { batchLimit: 1 }
      },
      limit: 2,
      itemGoal: {
        id: "fe-item-detail",
        kind: "extract_data",
        fields: ["id", "summary"],
        // Must NOT be prematurely refuted by the outer source's batchesRead === 1!
        extraction: { batchLimit: 1 }
      },
      returnToSource: true
    };

    const outcome = await runSymbolicFluxNode({
      environment: env,
      kb,
      goal,
      options: { reasoner: "symbolic", recordings: true, offlineEngine: true, teacherOnGap: "off" },
      getView: () => currentView,
      dispatch: (req) => {
        trace.push(`${req.action}:${String(req.targetRef ?? "")}`);
        if (req.targetRef === "src-list") {
          return {
            ok: true,
            view: currentView,
            data: {
              rows: [
                { id: "item-1", label: "Alpha Spec" },
                { id: "item-2", label: "Beta Spec" },
                { id: "item-3", label: "Gamma Spec" }
              ],
              coverage: { more: true }
            }
          };
        }
        if (req.targetRef === "item-one") {
          activeId = "item-1";
          currentView = makeDetailView("item-1", "Alpha Detail");
          return { ok: true, view: currentView };
        }
        if (req.targetRef === "item-two") {
          activeId = "item-2";
          currentView = makeDetailView("item-2", "Beta Detail");
          return { ok: true, view: currentView };
        }
        if (req.targetRef?.startsWith("detail-card-")) {
          return {
            ok: true,
            view: currentView,
            data: {
              rows: [{ id: `detail-${activeId}`, summary: `Opening summary for ${activeId}` }],
              coverage: { more: false }
            }
          };
        }
        if (req.targetRef === "back-btn") {
          currentView = indexView;
          return { ok: true, view: currentView };
        }
        return { ok: false, error: `Unexpected ${req.action}:${String(req.targetRef ?? "")}` };
      },
      verifyOffline: verifier.verifyOffline
    });

    expect(outcome.status).toBe("achieved");
    expect(outcome.offline.status).toBe("verified");
    expect(trace).toEqual([
      "read_list:src-list",
      "activate:item-one",
      "read_list:detail-card-item-1",
      "activate:back-btn",
      "activate:item-two",
      "read_list:detail-card-item-2",
      "activate:back-btn"
    ]);

    expect(shapeSymbolicRunOutputs(outcome.dataReturned, { goal, kb })).toEqual({
      columns: ["id", "label", "summary"],
      rows: [
        { id: "item-1", label: "Alpha Spec", summary: "Opening summary for item-1" },
        { id: "item-2", label: "Beta Spec", summary: "Opening summary for item-2" }
      ],
      totalRows: 2,
      rawRecordCount: 5,
      dedupedRemoved: 0,
      batchesRead: 1
    });
  });
});
