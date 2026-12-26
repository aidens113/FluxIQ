import { describe, expect, it } from "vitest";
import type { GoalSpec } from "@fluxiq/contracts/connections";
import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";
import type { Environment, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { groundAttributeText } from "../../grounding/index.ts";
import { runStratifiedInference } from "../../inference/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";
import { extractAndShapeRecords } from "../extraction-engine.ts";
import {
  MAX_SAME_VIEW_LIST_READS,
  buildSuppressedCandidateKey,
  decideNextSymbolicStep,
  evaluateGoalSatisfaction,
  extractForEachSourceItems,
  runSymbolicBenchmarkLoop
} from "../index.ts";
import { atom, clause, lit, makePack, makeTrans, v } from "./end-to-end-fixture.ts";

function createTestEnv(): Environment {
  return defineEnvironment({
    id: "candidate-ranking-dedup-env",
    title: "Candidate Ranking Same-View List Dedup Test Env",
    runtime: "neutral",
    attributes: {
      role: { weight: 3, compare: "exact" },
      label: { weight: 4, compare: "text" },
      text: { weight: 2, compare: "text" },
      href: { weight: 2, compare: "exact" },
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
      }
    },
    guidance: { instructions: "Read distinct collections once per view before advancing." },
    words: { view: "screen", node: "item" }
  });
}

function buildKb(env: Environment) {
  return compileKnowledgeBase(
    [
      FLUXIQ_GLOBAL_MODEL_V0,
      makePack([
        makeTrans(
          "l2.read-list",
          [
            clause(atom("active_goal_kind", lit("extract_data"))),
            clause(atom("offers_action", v("list", "nodeId"), lit("read_list")))
          ],
          "read_list",
          v("list", "nodeId"),
          "read_only",
          { supportCount: 30 }
        ),
        makeTrans(
          "l2.next-page",
          [
            clause(atom("active_goal_kind", lit("extract_data"))),
            clause(atom("offers_action", v("ctrl", "nodeId"), lit("next_page")))
          ],
          "next_page",
          v("ctrl", "nodeId"),
          "read_only",
          { supportCount: 5 }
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
          { supportCount: 10 }
        )
      ])
    ],
    env
  );
}

function ingest(env: Environment, kb: ReturnType<typeof compileKnowledgeBase>, view: EnvironmentView, stepIndex = 0) {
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

describe("candidate-ranking same-view read_list deduplication", () => {
  it("never re-reads listA or listB on an unchanged view even when stateSignature drifts between reads", () => {
    const env = createTestEnv();
    const kb = buildKb(env);
    const makeView = (marker: string): EnvironmentView => ({
      settled: true,
      context: { screen: `catalog_${marker}` },
      nodes: [
        { ref: "listA", attributes: { role: "grid", label: "Catalog Items", rowCount: 20 }, actions: ["read_list"] },
        { ref: "listB", attributes: { role: "list", label: "Secondary Items", rowCount: 5 }, actions: ["read_list"] },
        { ref: "pager", attributes: { role: "control", label: "Next Batch" }, actions: ["next_page"] }
      ]
    });

    const viewAfterDrift = makeView("drift_2");
    const { workingMemory, inferenceState } = ingest(env, kb, viewAfterDrift, 2);
    const listANodeId = [...workingMemory.nodes.values()].find(
      (n) => workingMemory.resolveRef(n.nodeId) === "listA"
    )!.nodeId;
    const listBNodeId = [...workingMemory.nodes.values()].find(
      (n) => workingMemory.resolveRef(n.nodeId) === "listB"
    )!.nodeId;

    const extractGoal: GoalSpec = {
      id: "extract-catalog",
      kind: "extract_data",
      fields: ["title", "author"],
      extraction: { batchLimit: 2 }
    };

    // After reading listA on sig_0 and drifting to sig_2 (readCollectionKeys does not cover sig_2::listA),
    // only unread listB may be selected.
    const afterListA = decideNextSymbolicStep({
      kb,
      environment: env,
      workingMemory,
      inferenceState,
      goal: extractGoal,
      trackingState: {
        batchesRead: 1,
        readCollectionKeys: new Set([`sig_0::${listANodeId}`]),
        batchReadStateKeys: new Set(["sig_0"])
      },
      history: [
        {
          stepIndex: 0,
          stateSignature: "sig_0",
          goalId: "extract-catalog",
          actionKey: `read_list::${listANodeId}::{}`,
          action: "read_list",
          targetNodeId: listANodeId,
          dataReturned: { rows: [{ title: "Nav Only" }], coverage: { more: true } }
        }
      ],
      dataReturned: [{ rows: [{ title: "Nav Only" }], coverage: { more: true } }],
      nowMs: 3_000
    });
    expect(afterListA.status).toBe("act");
    expect(afterListA.action?.action).toBe("read_list");
    expect(workingMemory.resolveRef(afterListA.action!.targetNodeId!)).toBe("listB");
    expect(
      afterListA.proofTree.runnerUps.some(
        (r) =>
          r.reason === "cycle_detected" &&
          (r.detail ?? "").includes(`List target "${listANodeId}" was already read on the current view.`)
      )
    ).toBe(true);

    // After reading both listA and listB once each on the unchanged view (no nav action between them),
    // neither listA nor listB may be selected again; planner advances immediately to next_page.
    const afterBothWithPager = decideNextSymbolicStep({
      kb,
      environment: env,
      workingMemory,
      inferenceState,
      goal: extractGoal,
      trackingState: {
        batchesRead: 2,
        readCollectionKeys: new Set([`sig_0::${listANodeId}`, `sig_1::${listBNodeId}`]),
        batchReadStateKeys: new Set(["sig_0", "sig_1"])
      },
      history: [
        {
          stepIndex: 0,
          stateSignature: "sig_0",
          goalId: "extract-catalog",
          actionKey: `read_list::${listANodeId}::{}`,
          action: "read_list",
          targetNodeId: listANodeId,
          dataReturned: { rows: [{ title: "Nav Only" }], coverage: { more: true } }
        },
        {
          stepIndex: 1,
          stateSignature: "sig_1",
          goalId: "extract-catalog",
          actionKey: `read_list::${listBNodeId}::{}`,
          action: "read_list",
          targetNodeId: listBNodeId,
          dataReturned: { rows: [{ title: "Still No Author" }], coverage: { more: true } }
        }
      ],
      dataReturned: [
        { rows: [{ title: "Nav Only" }], coverage: { more: true } },
        { rows: [{ title: "Still No Author" }], coverage: { more: true } }
      ],
      nowMs: 4_000
    });
    expect(afterBothWithPager.status).toBe("act");
    expect(afterBothWithPager.action?.action).toBe("next_page");
    const blockedTargets = afterBothWithPager.proofTree.runnerUps
      .filter((r) => r.reason === "cycle_detected")
      .map((r) => r.detail ?? "");
    expect(blockedTargets.some((d) => d.includes(listANodeId))).toBe(true);
    expect(blockedTargets.some((d) => d.includes(listBNodeId))).toBe(true);

    // Without a next_page control on the view, neither listA nor listB loops back.
    const noPagerView: EnvironmentView = {
      settled: true,
      context: { screen: "catalog_no_pager" },
      nodes: [
        { ref: "listA", attributes: { role: "grid", label: "Catalog Items", rowCount: 20 }, actions: ["read_list"] },
        { ref: "listB", attributes: { role: "list", label: "Secondary Items", rowCount: 5 }, actions: ["read_list"] }
      ]
    };
    const noPager = ingest(env, kb, noPagerView, 2);
    const noPagerA = [...noPager.workingMemory.nodes.values()].find(
      (n) => noPager.workingMemory.resolveRef(n.nodeId) === "listA"
    )!.nodeId;
    const noPagerB = [...noPager.workingMemory.nodes.values()].find(
      (n) => noPager.workingMemory.resolveRef(n.nodeId) === "listB"
    )!.nodeId;
    const afterBothNoPager = decideNextSymbolicStep({
      kb,
      environment: env,
      workingMemory: noPager.workingMemory,
      inferenceState: noPager.inferenceState,
      goal: { ...extractGoal, extraction: { batchLimit: 3 } },
      trackingState: {
        batchesRead: 2,
        readCollectionKeys: new Set([`sig_0::${noPagerA}`, `sig_1::${noPagerB}`]),
        batchReadStateKeys: new Set(["sig_0", "sig_1"])
      },
      history: [
        {
          stepIndex: 0,
          stateSignature: "sig_0",
          goalId: "extract-catalog",
          actionKey: `read_list::${noPagerA}::{}`,
          action: "read_list",
          targetNodeId: noPagerA,
          dataReturned: { rows: [{ title: "Nav Only" }], coverage: { more: true } }
        },
        {
          stepIndex: 1,
          stateSignature: "sig_1",
          goalId: "extract-catalog",
          actionKey: `read_list::${noPagerB}::{}`,
          action: "read_list",
          targetNodeId: noPagerB,
          dataReturned: { rows: [{ title: "Still Missing" }], coverage: { more: true } }
        }
      ],
      dataReturned: [
        { rows: [{ title: "Nav Only" }], coverage: { more: true } },
        { rows: [{ title: "Still Missing" }], coverage: { more: true } }
      ],
      nowMs: 4_000
    });
    expect(afterBothNoPager.status).toBe("knowledge_gap");
  });

  it("stops reading additional unread lists once MAX_SAME_VIEW_LIST_READS is reached and advances to next_page", () => {
    const env = createTestEnv();
    const kb = buildKb(env);
    const nodes: EnvironmentView["nodes"][number][] = Array.from(
      { length: MAX_SAME_VIEW_LIST_READS + 1 },
      (_, idx) => ({
        ref: `list-${String(idx + 1)}`,
        attributes: { role: "list", label: `Section ${String(idx + 1)}`, rowCount: 4 },
        actions: ["read_list"]
      })
    );
    nodes.push({ ref: "pager", attributes: { role: "control", label: "Next Batch" }, actions: ["next_page"] });

    let page = 1;
    const dispatched: string[] = [];
    const goal: GoalSpec = {
      id: "extract-capped-lists",
      kind: "extract_data",
      fields: ["title", "author"],
      extraction: { batchLimit: 2 }
    };

    const result = runSymbolicBenchmarkLoop({
      environment: env,
      kb,
      goal,
      maxCycleSafeSteps: 12,
      world: {
        currentView: () => ({
          settled: true,
          context: { screen: `page_${String(page)}` },
          nodes
        }),
        perform: (action, params) => {
          const target = String(params.target ?? "");
          dispatched.push(`${action}:${target}`);
          if (action === "read_list") {
            return {
              ok: true,
              view: { settled: true, context: { screen: `page_${String(page)}_drift_${String(dispatched.length)}` }, nodes },
              data: {
                rows: page === 1
                  ? [{ title: `Only title ${target}` }]
                  : [{ title: "Complete Item", author: "Ada" }],
                coverage: { more: page === 1 }
              }
            };
          }
          page += 1;
          return { ok: true, view: { settled: true, context: { screen: `page_${String(page)}` }, nodes } };
        }
      }
    });

    const page1Reads = dispatched.slice(0, MAX_SAME_VIEW_LIST_READS);
    expect(page1Reads.every((entry) => entry.startsWith("read_list:"))).toBe(true);
    expect(new Set(page1Reads).size).toBe(MAX_SAME_VIEW_LIST_READS);
    expect(dispatched[MAX_SAME_VIEW_LIST_READS]).toBe("next_page:pager");
    expect(dispatched[MAX_SAME_VIEW_LIST_READS + 1]).toMatch(/^read_list:/);
    expect(result.status).toBe("achieved");
  });
});

describe("for_each source extraction with default ['title'] field on card rows without id", () => {
  it("accepts { name, price, url } rows without an id key and immediately advances to open_next_item", () => {
    const env = createTestEnv();
    const kb = buildKb(env);
    const productRows = [
      { name: "Copper Kettle", price: "$1500", url: "/items/copper-kettle" },
      { name: "Iron Skillet", price: "$249.99", url: "/items/iron-skillet" }
    ];

    const shaped = extractAndShapeRecords({
      goal: {
        id: "english.for_each_source",
        kind: "extract_data",
        fields: ["title"],
        extraction: { rowLimit: 2 }
      },
      payloads: [{ rows: productRows }],
      kb
    });
    expect(shaped.missingRequiredFields).toEqual([]);
    expect(shaped.rows).toEqual([{ title: "Copper Kettle" }, { title: "Iron Skillet" }]);

    const items = extractForEachSourceItems([{ rows: productRows }]);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      itemId: "Copper Kettle",
      label: "Copper Kettle",
      address: "/items/copper-kettle"
    });

    const view: EnvironmentView = {
      settled: true,
      context: { screen: "catalog_grid" },
      nodes: [
        { ref: "card-1", attributes: { role: "link", label: "Copper Kettle", href: "/items/copper-kettle" }, actions: ["activate"] },
        { ref: "card-2", attributes: { role: "link", label: "Iron Skillet", href: "/items/iron-skillet" }, actions: ["activate"] }
      ]
    };
    const { workingMemory, inferenceState } = ingest(env, kb, view);
    const goal: GoalSpec = {
      id: "english.for_each",
      kind: "for_each",
      limit: 2,
      source: {
        id: "english.for_each_source",
        kind: "extract_data",
        fields: ["title"],
        extraction: { rowLimit: 2 }
      },
      itemGoal: {
        id: "english.for_each_item",
        kind: "extract_data",
        fields: ["summary", "price"]
      },
      returnToSource: true
    };

    const decision = decideNextSymbolicStep({
      kb,
      environment: env,
      workingMemory,
      inferenceState,
      goal,
      dataReturned: [{ rows: productRows }],
      nowMs: 2_000
    });
    expect(decision.status).toBe("act");
    expect(decision.forEachAction).toBe("open_next_item");
    expect(workingMemory.resolveRef(decision.action!.targetNodeId!)).toBe("card-1");
    expect(decision.forEachUpdate?.activeItemId).toBe("Copper Kettle");
  });

  it("ignores prior { value } probe reads and enters open_next_item for for_each wrapped in sequence", () => {
    const env = createTestEnv();
    const kb = buildKb(env);
    const probePayloads = [
      { value: "" },
      { value: "" },
      { value: "Home" },
      { value: "Search" },
      { value: "Account" },
      { value: "Menu" }
    ];
    const listPayload = {
      rows: [
        { title: "Quest Alpha", url: "/items/quest-alpha" },
        { title: "Quest Beta", url: "/items/quest-beta" },
        { title: "Quest Gamma", url: "/items/quest-gamma" },
        { title: "Quest Delta", url: "/items/quest-delta" }
      ],
      coverage: { more: true }
    };

    expect(extractForEachSourceItems(probePayloads, { requiredFields: ["title"] })).toEqual([]);
    const filtered = extractForEachSourceItems([...probePayloads, listPayload]);
    expect(filtered.map((item) => item.label)).toEqual([
      "Quest Alpha",
      "Quest Beta",
      "Quest Gamma",
      "Quest Delta"
    ]);

    const view: EnvironmentView = {
      settled: true,
      context: { screen: "search_results" },
      nodes: [
        { ref: "item-1", attributes: { role: "link", label: "Quest Alpha", href: "/items/quest-alpha" }, actions: ["activate"] },
        { ref: "item-2", attributes: { role: "link", label: "Quest Beta", href: "/items/quest-beta" }, actions: ["activate"] },
        { ref: "pager", attributes: { role: "control", label: "Next" }, actions: ["next_page"] }
      ]
    };
    const { workingMemory, inferenceState } = ingest(env, kb, view);

    const sequenceGoal: GoalSpec = {
      id: "seq-search-and-drill",
      kind: "sequence",
      steps: [
        {
          id: "step-search",
          kind: "achieve_facts",
          facts: [clause(atom("view_context", lit("screen"), lit("search_results")))]
        },
        {
          id: "step-drill",
          kind: "for_each",
          source: {
            id: "step-drill-source",
            kind: "extract_data",
            fields: ["title"],
            extraction: { rowLimit: 4, sort: { field: "popularity", direction: "asc", applyInEnvironment: true } }
          },
          itemGoal: {
            id: "step-drill-item",
            kind: "extract_data",
            fields: ["summary", "price"]
          },
          returnToSource: true
        }
      ]
    };

    // Before read_list runs, prior { value } probes must NOT satisfy for_each.source.
    const beforeList = evaluateGoalSatisfaction(
      sequenceGoal,
      inferenceState,
      workingMemory,
      probePayloads,
      { latchedStepIndices: new Set([0]) }
    );
    expect(beforeList.truth).toBe("unknown");
    expect(beforeList.activeSubgoal?.id).toBe("step-drill-source");

    // Once read_list runs after those probes, sequence-wrapped for_each must enter open_next_item on Quest Alpha.
    const decision = decideNextSymbolicStep({
      kb,
      environment: env,
      workingMemory,
      inferenceState,
      goal: sequenceGoal,
      dataReturned: [...probePayloads, listPayload],
      nowMs: 3_000
    });
    expect(decision.status).toBe("act");
    expect(decision.forEachAction).toBe("open_next_item");
    expect(decision.forEachUpdate?.activeItemId).toBe("Quest Alpha");
    expect(workingMemory.resolveRef(decision.action!.targetNodeId!)).toBe("item-1");
  });
});

describe("extract_data batchLimit: 2 completion on single-page result sets", () => {
  it("achieves on page 1 when all distinct lists are read and no next_page control exists, even if coverage.more is true", () => {
    const env = createTestEnv();
    const kb = buildKb(env);
    const singlePageView: EnvironmentView = {
      settled: true,
      context: { screen: "category_single_page" },
      nodes: [
        { ref: "list-1", attributes: { role: "grid", label: "Catalog", rowCount: 3 }, actions: ["read_list"] },
        { ref: "list-2", attributes: { role: "list", label: "Related", rowCount: 2 }, actions: ["read_list"] },
        { ref: "list-3", attributes: { role: "list", label: "Featured", rowCount: 1 }, actions: ["read_list"] }
      ]
    };
    const { workingMemory, inferenceState } = ingest(env, kb, singlePageView, 3);
    const ids = Object.fromEntries(
      ["list-1", "list-2", "list-3"].map((ref) => [
        ref,
        [...workingMemory.nodes.values()].find((n) => workingMemory.resolveRef(n.nodeId) === ref)!.nodeId
      ])
    ) as Record<"list-1" | "list-2" | "list-3", string>;

    const goal: GoalSpec = {
      id: "extract-helmets-2p",
      kind: "extract_data",
      fields: ["title", "brand", "price", "rating", "url"],
      extraction: { batchLimit: 2 }
    };
    const payloads = [
      {
        rows: [
          { title: "Aero Helmet", brand: "Velo", price: "$120", rating: "4.8 out of 5 stars", url: "https://example.org/h/1" },
          { title: "Trail Helmet", brand: "Peak", price: "$95", rating: "4.6 out of 5 stars", url: "https://example.org/h/2" }
        ],
        coverage: { more: false }
      },
      {
        rows: [{ title: "Road Helmet", brand: "Velo", price: "$150", rating: "4.9 out of 5 stars", url: "https://example.org/h/3" }],
        coverage: { more: false }
      },
      {
        rows: [{ title: "Mini Bell", brand: "Chime", price: "$12", rating: "4.5 out of 5 stars", url: "https://example.org/h/4" }],
        coverage: { more: true }
      }
    ];
    const history = (["list-1", "list-2", "list-3"] as const).map((ref, idx) => ({
      stepIndex: idx,
      stateSignature: workingMemory.stateSignature,
      goalId: goal.id!,
      actionKey: `read_list::${ids[ref]}::{}`,
      action: "read_list",
      targetNodeId: ids[ref],
      dataReturned: payloads[idx]!
    }));

    const achieved = decideNextSymbolicStep({
      kb,
      environment: env,
      workingMemory,
      inferenceState,
      goal,
      history,
      trackingState: {
        batchesRead: 3,
        readCollectionKeys: new Set(history.map((h) => `${workingMemory.stateSignature}::${h.targetNodeId}`)),
        batchReadStateKeys: new Set([workingMemory.stateSignature])
      },
      dataReturned: payloads,
      nowMs: 4_000
    });
    expect(achieved.status).toBe("achieved");
    expect(achieved.goalEvaluation.truth).toBe("true");
    expect(achieved.goalEvaluation.details).toContain("no next-batch control or unread list remains");

    // When coverage.more is false, no next control or unread lists remain, and required fields are missing,
    // evaluateGoalSatisfaction refutes cleanly instead of waiting in unknown/knowledge_gap.
    const refuted = evaluateGoalSatisfaction(
      goal,
      inferenceState,
      workingMemory,
      [{ rows: [{ title: "Aero Helmet" }], coverage: { more: false } }],
      {
        batchesRead: 1,
        distinctPagesRead: 1,
        sameViewListsRead: 3,
        hasNextBatchControl: false,
        hasUnreadListOnCurrentView: false
      }
    );
    expect(refuted.truth).toBe("false");
    expect(refuted.details).toContain("No further batches or unread lists remain");
  });
});

describe("suppressedActionKeys counterfactual runner-up selection", () => {
  it("skips a suppressed (stateSignature, ruleId, targetNodeId), pivots to runner-up #2, and does not suppress on a different stateSignature", () => {
    const env = createTestEnv();
    const pack = makePack([
      makeTrans("rule.first", [
        clause(atom("node_attr", v("n", "nodeId"), lit("role"), lit("link"))),
        clause(atom("offers_action", v("n", "nodeId"), lit("activate")))
      ], "activate", v("n", "nodeId"), "read_only", { supportCount: 20 })
    ]);
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, pack], env);
    const view: EnvironmentView = {
      settled: true, context: { screen: "list" },
      nodes: [
        { ref: "item-a", attributes: { role: "link", label: "Alpha" }, actions: ["activate"] },
        { ref: "item-b", attributes: { role: "link", label: "Beta" }, actions: ["activate"] }
      ]
    };
    const { workingMemory, inferenceState } = ingest(env, kb, view);
    const goal: GoalSpec = { id: "g", kind: "achieve_facts", facts: [clause(atom("view_context", lit("screen"), lit("done")))] };

    const first = decideNextSymbolicStep({ kb, environment: env, workingMemory, inferenceState, goal, nowMs: 1_000 });
    expect(first.status).toBe("act");
    const firstTarget = first.action!.targetNodeId!;
    const suppressed = new Set([buildSuppressedCandidateKey(workingMemory.stateSignature, "rule.first", firstTarget)]);

    const pivoted = decideNextSymbolicStep({
      kb, environment: env, workingMemory, inferenceState, goal, suppressedActionKeys: suppressed, nowMs: 1_000
    });
    expect(pivoted.status).toBe("act");
    expect(pivoted.action!.targetNodeId).not.toBe(firstTarget);
    expect(pivoted.proofTree.runnerUps.some((r) => r.ruleId === "rule.first" && r.reason === "cycle_detected")).toBe(true);

    // Different stateSignature must NOT suppress (rule.first, firstTarget).
    const otherView: EnvironmentView = {
      settled: true, context: { screen: "list_v2" }, nodes: view.nodes
    };
    const other = ingest(env, kb, otherView);
    const unsuppressed = decideNextSymbolicStep({
      kb, environment: env, workingMemory: other.workingMemory, inferenceState: other.inferenceState,
      goal, suppressedActionKeys: suppressed, nowMs: 1_000
    });
    expect(unsuppressed.status).toBe("act");
    expect(unsuppressed.action!.targetNodeId).toBe(firstTarget);

    // Raw actionKey suppression is also honored.
    const byActionKey = decideNextSymbolicStep({
      kb, environment: env, workingMemory, inferenceState, goal,
      suppressedActionKeys: new Set([first.action!.actionKey]), nowMs: 1_000
    });
    expect(byActionKey.status).toBe("act");
    expect(byActionKey.action!.targetNodeId).not.toBe(firstTarget);
  });
});
