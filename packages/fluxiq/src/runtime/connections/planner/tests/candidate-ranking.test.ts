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
  decideNextSymbolicStep,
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
});
