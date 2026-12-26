import { describe, expect, it } from "vitest";
import type { GoalSpec } from "@fluxiq/contracts/connections";
import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";
import type { Environment, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { groundAttributeText } from "../../grounding/index.ts";
import { runStratifiedInference } from "../../inference/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";
import {
  computeViewReadProgress,
  decideNextSymbolicStep,
  extractForEachSourceItems,
  getNextBatchSuppressionReason,
  isReadOnlyGoal
} from "../index.ts";
import { atom, clause, lit, makePack, makeTrans, v } from "./end-to-end-fixture.ts";

function createTestEnv(): Environment {
  return defineEnvironment({
    id: "iter16-pagination-foreach-safety-env",
    title: "Iteration 16 Pagination, For-Each, and Read-Only Safety Test Env",
    runtime: "neutral",
    attributes: {
      role: { weight: 3, compare: "exact" },
      label: { weight: 4, compare: "text" },
      text: { weight: 2, compare: "text" },
      href: { weight: 2, compare: "exact" },
      rel: { weight: 2, compare: "exact" },
      status: { weight: 2, compare: "exact" },
      rowCount: { state: true }
    },
    identity: { idFrom: ["role", "label"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
    actions: {
      activate: {
        description: "Activate a control.",
        params: z.object({ target: environmentNodeId() }),
        returns: "view",
        explorable: true
      },
      enter_text: {
        description: "Enter text into a field.",
        params: z.object({ target: environmentNodeId(), text: z.string() }),
        returns: "view",
        explorable: true
      },
      read_list: {
        description: "Read structured rows from a collection.",
        params: z.object({ target: environmentNodeId() }),
        returns: "data",
        reads: ["label", "text", "href"],
        explorable: true,
        repeatable: true
      },
      next_page: {
        description: "Advance to the next result batch.",
        params: z.object({ target: environmentNodeId() }),
        returns: "view",
        explorable: true
      },
      commit_order: {
        description: "Commit a lasting transaction.",
        params: z.object({ target: environmentNodeId() }),
        returns: "view",
        lasting: "money"
      }
    },
    guidance: { instructions: "Read collections and operate controls safely." },
    words: { view: "screen", node: "item" }
  });
}

function ingestWithGrounding(
  env: Environment,
  kb: ReturnType<typeof compileKnowledgeBase>,
  view: EnvironmentView,
  stepIndex = 0
) {
  const workingMemory = ingestEnvironmentView({
    environment: env,
    view,
    lexicon: kb.lexicon,
    groundText: (g) =>
      groundAttributeText({
        nodeId: g.nodeId,
        attribute: g.attribute,
        text: g.text,
        lexicon: g.lexicon ?? kb.lexicon,
        stepIndex: g.stepIndex,
        observedAtMs: g.observedAtMs
      }),
    viewSequence: stepIndex,
    observedAtMs: (stepIndex + 1) * 1_000
  });
  const inferenceState = runStratifiedInference({ kb, workingMemory });
  return { workingMemory, inferenceState };
}

describe("Iteration 16: batchLimit hard pagination stop", () => {
  it("suppresses next_page and click-next-page-link once distinctPagesRead reaches batchLimit: 2 (and after 1 next_page hop)", () => {
    const env = createTestEnv();
    const kb = compileKnowledgeBase(
      [
        FLUXIQ_GLOBAL_MODEL_V0,
        makePack([
          makeTrans(
            "l2.next-page-action",
            [
              clause(atom("active_goal_kind", lit("extract_data"))),
              clause(atom("offers_action", v("ctrl", "nodeId"), lit("next_page")))
            ],
            "next_page",
            v("ctrl", "nodeId"),
            "read_only",
            { supportCount: 200 }
          ),
          makeTrans(
            "click-next-page-link",
            [
              clause(atom("active_goal_kind", lit("extract_data"))),
              clause(atom("node_attr", v("ctrl", "nodeId"), lit("role"), lit("link"))),
              clause(atom("node_attr", v("ctrl", "nodeId"), lit("rel"), lit("next"))),
              clause(atom("offers_action", v("ctrl", "nodeId"), lit("activate")))
            ],
            "activate",
            v("ctrl", "nodeId"),
            "read_only",
            { supportCount: 20 }
          )
        ])
      ],
      env
    );

    const page2View: EnvironmentView = {
      settled: true,
      context: { screen: "results_page_2" },
      nodes: [
        { ref: "pager", attributes: { role: "control", label: "Pager" }, actions: ["next_page"] },
        { ref: "next-link", attributes: { role: "link", label: "Older entries", rel: "next" }, actions: ["activate"] },
        { ref: "unread-secondary", attributes: { role: "list", label: "Related", rowCount: 3 }, actions: ["read_list"] }
      ]
    };
    const { workingMemory, inferenceState } = ingestWithGrounding(env, kb, page2View, 3);

    const goal: GoalSpec = {
      id: "extract-two-pages",
      kind: "extract_data",
      fields: ["title", "author"],
      extraction: { batchLimit: 2 }
    };

    const twoPagesHistory = [
      {
        stepIndex: 0,
        stateSignature: "sig_page_1",
        goalId: "extract-two-pages",
        actionKey: "read_list::list-1::{}",
        action: "read_list",
        targetNodeId: "list-1",
        dataReturned: { rows: [{ title: "Row 1" }], coverage: { more: true } }
      },
      {
        stepIndex: 1,
        stateSignature: "sig_page_1",
        goalId: "extract-two-pages",
        actionKey: "next_page::pager::{}",
        action: "next_page",
        targetNodeId: "pager"
      },
      {
        stepIndex: 2,
        stateSignature: "sig_page_2",
        goalId: "extract-two-pages",
        actionKey: "read_list::list-2::{}",
        action: "read_list",
        targetNodeId: "list-2",
        dataReturned: { rows: [{ title: "Row 2" }], coverage: { more: true } }
      }
    ];

    const progress = computeViewReadProgress({
      history: twoPagesHistory,
      trackingState: { batchesRead: 2 },
      readCollectionKeys: new Set(["sig_page_1::list-1", "sig_page_2::list-2"]),
      workingMemory,
      inferenceState,
      environment: env,
      kb
    });
    expect(progress.distinctPagesRead).toBe(2);
    expect(progress.nextBatchHops).toBe(1);
    expect(progress.pagesEntered).toBe(2);

    const decisionAfter2 = decideNextSymbolicStep({
      kb,
      environment: env,
      workingMemory,
      inferenceState,
      goal,
      history: twoPagesHistory,
      dataReturned: [
        { rows: [{ title: "Row 1" }], coverage: { more: true } },
        { rows: [{ title: "Row 2" }], coverage: { more: true } }
      ],
      nowMs: 4_000
    });
    expect(decisionAfter2.status).toBe("knowledge_gap");
    const suppressedIds = decisionAfter2.proofTree.runnerUps
      .filter((r) => r.reason === "precondition_false" && (r.detail ?? "").includes("batchLimit (2)"))
      .map((r) => r.ruleId);
    expect(suppressedIds).toContain("l2.next-page-action");
    expect(suppressedIds).toContain("click-next-page-link");

    // Also suppress immediately after 1 next_page hop even before page 2 read_list runs.
    const afterHop1History = twoPagesHistory.slice(0, 2);
    const hop1Progress = computeViewReadProgress({
      history: afterHop1History,
      trackingState: { batchesRead: 1 },
      readCollectionKeys: new Set(["sig_page_1::list-1"]),
      workingMemory,
      inferenceState,
      environment: env,
      kb
    });
    expect(hop1Progress.distinctPagesRead).toBe(1);
    expect(hop1Progress.pagesEntered).toBe(2);

    const decisionAfterHop1 = decideNextSymbolicStep({
      kb,
      environment: env,
      workingMemory,
      inferenceState,
      goal,
      history: afterHop1History,
      dataReturned: [{ rows: [{ title: "Row 1" }], coverage: { more: true } }],
      nowMs: 3_000
    });
    expect(decisionAfterHop1.status).toBe("knowledge_gap");
    expect(
      getNextBatchSuppressionReason({
        activeGoal: goal,
        forEachTarget: undefined,
        sourcePayloads: [],
        inferenceState,
        workingMemory,
        distinctPagesRead: hop1Progress.distinctPagesRead,
        pagesEntered: hop1Progress.pagesEntered,
        inputBindings: {}
      })
    ).toContain("batchLimit (2)");

    // Page 1 (before hop) must still allow next_page.
    const page1OnlyHistory = twoPagesHistory.slice(0, 1);
    const page1Decision = decideNextSymbolicStep({
      kb,
      environment: env,
      workingMemory,
      inferenceState,
      goal,
      history: page1OnlyHistory,
      dataReturned: [{ rows: [{ title: "Row 1" }], coverage: { more: true } }],
      nowMs: 2_000
    });
    expect(page1Decision.status).toBe("act");
    expect(page1Decision.action?.action).toBe("next_page");
  });

  it("suppresses click-next-page-link on for_each limit: 4 after reading 5 rows and opens item 1", () => {
    const env = createTestEnv();
    const kb = compileKnowledgeBase(
      [
        FLUXIQ_GLOBAL_MODEL_V0,
        makePack([
          makeTrans(
            "click-next-page-link-2",
            [
              clause(atom("active_goal_kind", lit("for_each"))),
              clause(atom("node_attr", v("ctrl", "nodeId"), lit("role"), lit("link"))),
              clause(atom("node_attr", v("ctrl", "nodeId"), lit("rel"), lit("next"))),
              clause(atom("offers_action", v("ctrl", "nodeId"), lit("activate")))
            ],
            "activate",
            v("ctrl", "nodeId"),
            "read_only",
            { supportCount: 30 }
          ),
          makeTrans(
            "l2.open-item",
            [
              clause(atom("active_goal_kind", lit("for_each"))),
              clause(atom("node_attr", v("ctrl", "nodeId"), lit("role"), lit("link"))),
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

    const view: EnvironmentView = {
      settled: true,
      context: { screen: "docs_index" },
      nodes: [
        { ref: "next-doc", attributes: { role: "link", label: "next", rel: "next", href: "/docs/next" }, actions: ["activate"] },
        { ref: "item-1", attributes: { role: "link", label: "string", href: "/docs/string" }, actions: ["activate"] },
        { ref: "item-2", attributes: { role: "link", label: "re", href: "/docs/re" }, actions: ["activate"] }
      ]
    };
    const { workingMemory, inferenceState } = ingestWithGrounding(env, kb, view);

    const fiveRows = [
      { title: "string", url: "/docs/string" },
      { title: "re", url: "/docs/re" },
      { title: "difflib", url: "/docs/difflib" },
      { title: "textwrap", url: "/docs/textwrap" },
      { title: "unicodedata", url: "/docs/unicodedata" }
    ];

    const goal: GoalSpec = {
      id: "drill-stdlib-text",
      kind: "for_each",
      limit: 4,
      source: {
        id: "src-modules",
        kind: "extract_data",
        fields: ["title", "url"],
        extraction: { batchLimit: 5 }
      },
      itemGoal: {
        id: "item-summary",
        kind: "extract_data",
        fields: ["summary"]
      }
    };

    const decision = decideNextSymbolicStep({
      kb,
      environment: env,
      workingMemory,
      inferenceState,
      goal,
      dataReturned: [{ rows: fiveRows, coverage: { more: true } }],
      nowMs: 2_000
    });

    expect(decision.status).toBe("act");
    expect(decision.forEachAction).toBe("open_next_item");
    expect(workingMemory.resolveRef(decision.action!.targetNodeId!)).toBe("item-1");
    expect(decision.proofTree.winner?.ruleId).toBe("l2.open-item");

    // Even when no item link matches, click-next-page-link* stays suppressed.
    const noMatchView: EnvironmentView = {
      settled: true,
      context: { screen: "docs_index_only_next" },
      nodes: [
        { ref: "next-doc", attributes: { role: "link", label: "next", rel: "next", href: "/docs/next" }, actions: ["activate"] }
      ]
    };
    const noMatchIngest = ingestWithGrounding(env, kb, noMatchView);
    const noMatchDecision = decideNextSymbolicStep({
      kb,
      environment: env,
      workingMemory: noMatchIngest.workingMemory,
      inferenceState: noMatchIngest.inferenceState,
      goal,
      dataReturned: [{ rows: fiveRows, coverage: { more: true } }],
      nowMs: 2_000
    });
    expect(noMatchDecision.status).toBe("knowledge_gap");
    expect(
      noMatchDecision.proofTree.runnerUps.some(
        (r) =>
          r.ruleId === "click-next-page-link-2" &&
          r.reason === "precondition_false" &&
          (r.detail ?? "").includes("already collected at least 4")
      )
    ).toBe(true);
  });
});

describe("Iteration 16: general for_each primary-column item label extraction", () => {
  it("picks formula column instead of rank '#1', numeric events, or percentage field", () => {
    const items = extractForEachSourceItems([
      {
        rows: [
          { rank: "#1", formula: "ca-certificates", events: "657,433", field: "1.9%" },
          { rank: "#2", formula: "openssl@3", events: "512,100", field: "1.5%" }
        ]
      }
    ]);

    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ itemId: "ca-certificates", label: "ca-certificates" });
    expect(items[1]).toMatchObject({ itemId: "openssl@3", label: "openssl@3" });
  });

  it("skips empty or generic thumbnail labels ('link'/'image') and picks sibling heading text and address", () => {
    const items = extractForEachSourceItems([
      {
        rows: [
          {
            a_thumbnail: "link",
            a_thumbnail_url: "/media/thumb-1",
            a_heading: "Artemis II Crew",
            a_heading_url: "/missions/artemis-ii"
          },
          {
            a_thumbnail: "",
            a_thumbnail_url: "/missions/europa-clipper",
            hds_a11y_heading_22: "Europa Clipper"
          },
          {
            a_thumbnail: "image",
            a_thumbnail_url: "/media/thumb-3",
            mission: "Voyager 1",
            mission_url: "/missions/voyager-1"
          }
        ]
      }
    ]);

    expect(items).toHaveLength(3);
    expect(items[0]).toMatchObject({
      itemId: "Artemis II Crew",
      label: "Artemis II Crew",
      address: "/missions/artemis-ii"
    });
    expect(items[1]).toMatchObject({
      itemId: "Europa Clipper",
      label: "Europa Clipper",
      address: "/missions/europa-clipper"
    });
    expect(items[2]).toMatchObject({
      itemId: "Voyager 1",
      label: "Voyager 1",
      address: "/missions/voyager-1"
    });
  });

  it("skips ranks ('1.'), pure dates, percentages, and URLs when picking the first clean fallback column", () => {
    const items = extractForEachSourceItems([
      {
        rows: [
          { col_a: "1.", col_b: "2026-12-01", col_c: "12.5%", col_d: "https://example.org/a", agency: "NSF" },
          { col_a: "2.", col_b: "2026-12-02", col_c: "9.1%", col_d: "https://example.org/b", agency: "NIST" }
        ]
      }
    ]);

    expect(items).toHaveLength(2);
    expect(items[0]?.label).toBe("NSF");
    expect(items[1]?.label).toBe("NIST");
  });
});

describe("Iteration 16: read-only goal safety filtering", () => {
  it("blocks reversible add-to-cart, submit-form, and lasting commit_order on extract_data and sorted_results goals", () => {
    const env = createTestEnv();
    const kb = compileKnowledgeBase(
      [
        FLUXIQ_GLOBAL_MODEL_V0,
        makePack([
          makeTrans(
            "l2.trans.add-to-cart",
            [
              clause(atom("phrase_concept", v("ctrl", "nodeId"), lit("add_to_cart"), lit("positive"))),
              clause(atom("offers_action", v("ctrl", "nodeId"), lit("activate")))
            ],
            "activate",
            v("ctrl", "nodeId"),
            "reversible",
            { supportCount: 40 }
          ),
          makeTrans(
            "l2.trans.submit-form",
            [
              clause(atom("phrase_concept", v("ctrl", "nodeId"), lit("submit_form"), lit("positive"))),
              clause(atom("offers_action", v("ctrl", "nodeId"), lit("activate")))
            ],
            "activate",
            v("ctrl", "nodeId"),
            "reversible",
            { supportCount: 35 }
          ),
          makeTrans(
            "l2.trans.commit-order",
            [
              clause(atom("offers_action", v("ctrl", "nodeId"), lit("commit_order")))
            ],
            "commit_order",
            v("ctrl", "nodeId"),
            "lasting",
            { supportCount: 200 }
          ),
          makeTrans(
            "l2.trans.read-list",
            [
              clause(atom("active_goal_kind", lit("extract_data"))),
              clause(atom("offers_action", v("list", "nodeId"), lit("read_list")))
            ],
            "read_list",
            v("list", "nodeId"),
            "read_only",
            { supportCount: 2 }
          ),
          makeTrans(
            "l2.trans.enter-search",
            [
              clause(atom("active_goal_kind", lit("achieve_facts"))),
              clause(atom("node_attr", v("field", "nodeId"), lit("role"), lit("search_input"))),
              clause(atom("node_attr", v("field", "nodeId"), lit("status"), lit("empty"))),
              clause(atom("input_binding", lit("targetQuery"), v("q", "string"))),
              clause(atom("offers_action", v("field", "nodeId"), lit("enter_text")))
            ],
            "enter_text",
            v("field", "nodeId"),
            "reversible",
            { params: { text: v("q", "string") }, supportCount: 1 }
          )
        ])
      ],
      env
    );

    const storeView: EnvironmentView = {
      settled: true,
      context: { screen: "catalog_results" },
      nodes: [
        { ref: "cart-btn", attributes: { role: "button", label: "Add to cart" }, actions: ["activate"] },
        { ref: "submit-btn", attributes: { role: "button", label: "Submit form" }, actions: ["activate"] },
        { ref: "order-btn", attributes: { role: "button", label: "Place order" }, actions: ["commit_order"] },
        { ref: "items-grid", attributes: { role: "grid", label: "Items", rowCount: 10 }, actions: ["read_list"] }
      ]
    };
    const { workingMemory, inferenceState } = ingestWithGrounding(env, kb, storeView);

    // 1. extract_data chooses read_only read_list despite much higher supportCount on add-to-cart / submit-form / commit-order.
    const extractGoal: GoalSpec = {
      id: "extract-items",
      kind: "extract_data",
      fields: ["title", "price"]
    };
    expect(isReadOnlyGoal(extractGoal)).toBe(true);
    const extractDecision = decideNextSymbolicStep({
      kb,
      environment: env,
      workingMemory,
      inferenceState,
      goal: extractGoal,
      nowMs: 2_000
    });
    expect(extractDecision.status).toBe("act");
    expect(extractDecision.action?.action).toBe("read_list");
    const blockedOnExtract = extractDecision.proofTree.runnerUps
      .filter((r) => r.reason === "blocked_by_safety")
      .map((r) => r.ruleId);
    expect(blockedOnExtract).toContain("l2.trans.add-to-cart");
    expect(blockedOnExtract).toContain("l2.trans.submit-form");
    expect(blockedOnExtract).toContain("l2.trans.commit-order");

    // 2. sorted_results with NO read_only candidate returns knowledge_gap, never add-to-cart.
    const sortedGoal: GoalSpec = {
      id: "sort-results",
      kind: "achieve_facts",
      facts: [clause(atom("view_state", lit("sorted_results")))]
    };
    expect(isReadOnlyGoal(sortedGoal)).toBe(true);
    const sortedDecision = decideNextSymbolicStep({
      kb,
      environment: env,
      workingMemory,
      inferenceState,
      goal: sortedGoal,
      nowMs: 2_000
    });
    expect(sortedDecision.status).toBe("knowledge_gap");
    const blockedOnSort = sortedDecision.proofTree.runnerUps
      .filter((r) => r.reason === "blocked_by_safety")
      .map((r) => r.ruleId);
    expect(blockedOnSort).toContain("l2.trans.add-to-cart");
    expect(blockedOnSort).toContain("l2.trans.submit-form");
    expect(blockedOnSort).toContain("l2.trans.commit-order");

    // 3. search_results allows benign reversible enter_text into search_input while still blocking add-to-cart.
    const searchView: EnvironmentView = {
      settled: true,
      context: { screen: "home" },
      nodes: [
        { ref: "cart-btn", attributes: { role: "button", label: "Add to cart" }, actions: ["activate"] },
        { ref: "search-box", attributes: { role: "search_input", label: "Search", status: "empty" }, actions: ["enter_text"] }
      ]
    };
    const searchIngest = ingestWithGrounding(env, kb, searchView);
    const searchGoal: GoalSpec = {
      id: "search-items",
      kind: "achieve_facts",
      facts: [clause(atom("view_state", lit("search_results")))],
      inputBindings: { targetQuery: "buy laptop" }
    };
    expect(isReadOnlyGoal(searchGoal)).toBe(true);
    const searchDecision = decideNextSymbolicStep({
      kb,
      environment: env,
      workingMemory: searchIngest.workingMemory,
      inferenceState: searchIngest.inferenceState,
      goal: searchGoal,
      nowMs: 2_000
    });
    expect(searchDecision.status).toBe("act");
    expect(searchDecision.action?.action).toBe("enter_text");
    expect(
      searchDecision.proofTree.runnerUps.some(
        (r) => r.ruleId === "l2.trans.add-to-cart" && r.reason === "blocked_by_safety"
      )
    ).toBe(true);

    // 4. Explicit purchase goal is NOT treated as read-only, so lasting permission gating remains intact.
    const purchaseGoal: GoalSpec = {
      id: "purchase-item",
      kind: "achieve_facts",
      facts: [clause(atom("workflow_status", lit("completed")))]
    };
    expect(isReadOnlyGoal(purchaseGoal)).toBe(false);
    const purchaseDecision = decideNextSymbolicStep({
      kb,
      environment: env,
      workingMemory,
      inferenceState,
      goal: purchaseGoal,
      allowLasting: false,
      nowMs: 2_000
    });
    expect(purchaseDecision.status).toBe("act");
    expect(purchaseDecision.action?.action).toBe("commit_order");
    expect(purchaseDecision.requiresPermission).toBe(true);
  });
});
