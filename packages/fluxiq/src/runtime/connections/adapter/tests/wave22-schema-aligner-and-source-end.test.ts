import { describe, expect, it, vi } from "vitest";
import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
import type {
  ActionSafetyLevel, ConditionClause, ConnectionRule, FactAtom, FactTerm,
  ForEachGoalSpec, KnowledgePackDigestInput, TransitionRule
} from "@fluxiq/contracts/connections";
import { defineEnvironment, environmentNodeId, z, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { parseFluxNodeRunResult, parseFluxNodeSpec, type FluxNodeSpecInput } from "@fluxiq/contracts/fluxnode";
import type { JsonObject } from "../../../../core/index.ts";
import { runFluxNodeSymbolic, type FluxNodeSymbolicRunInput } from "../../../../framework/automation-service/service/fluxnode/symbolic/index.ts";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import {
  alignBatchSchema, buildFieldAliasIndex, extractAndShapeRecords, shapeSymbolicRunOutputs
} from "../../planner/index.ts";
import { runSymbolicFluxNode } from "../index.ts";

const lit = (value: string | number | boolean | null): FactTerm => ({ kind: "literal", value });
const v = (name: string, valueType?: string): FactTerm =>
  valueType !== undefined ? { kind: "variable", name, valueType } : { kind: "variable", name };
const atom = (predicate: string, ...args: FactTerm[]): FactAtom => ({ predicate, args });
const when = (factAtom: FactAtom, expectedTruth: "true" | "false" | "unknown" = "true"): ConditionClause => ({
  atom: factAtom, expectedTruth
});
const prov = (specificity: number, supportCount = 5) => ({
  supportCount, distinctContextCount: 2, logicalCounterexampleCount: 0, environmentFaultCount: 0,
  specificity, recencyMs: 1_000, linguisticMatchStrength: 1,
  supportIds: ["wave22"], logicalCounterexampleIds: [], source: "wave22"
});
const mkRule = (
  id: string, clauses: readonly ConditionClause[], action: TransitionRule["do"],
  opts: { supportCount?: number; safety?: ActionSafetyLevel } = {}
): TransitionRule => ({
  kind: "transition", id, name: id, layer: "l2_environment", evidenceGrade: "validated",
  provenance: prov(clauses.length, opts.supportCount ?? 5), when: [...clauses], do: action,
  expect: [], safety: opts.safety ?? "read_only", enabled: true
});

function makeForEachEnv() {
  return defineEnvironment({
    id: "wave22-neutral-env", title: "Wave 22 Neutral Env", runtime: "neutral",
    attributes: {
      role: { weight: 3, compare: "exact" }, label: { weight: 4, compare: "text" },
      href: { weight: 2, compare: "exact" }, status: { state: true }
    },
    identity: { idFrom: ["role", "label", "href"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
    actions: {
      read_list: { description: "Read records.", params: z.object({ target: environmentNodeId() }), returns: "data", repeatable: true },
      click: { description: "Open item.", params: z.object({ target: environmentNodeId() }), returns: "view", explorable: true },
      next_page: { description: "Advance batch.", params: z.object({ target: environmentNodeId() }), returns: "view" },
      back: { description: "Return to list.", params: z.object({}), returns: "view" }
    },
    guidance: { instructions: "Extract paginated records, drill into each item, and return." },
    words: { view: "screen", node: "item" }
  });
}

function makeForEachKb(env: ReturnType<typeof makeForEachEnv>) {
  const rules: ConnectionRule[] = [
    mkRule(
      "l2.read-list",
      [when(atom("active_goal_kind", lit("extract_data"))), when(atom("offers_action", v("list", "nodeId"), lit("read_list")))],
      { action: "read_list", target: v("list", "nodeId") },
      { supportCount: 20 }
    ),
    mkRule(
      "l2.next-batch",
      [when(atom("active_goal_kind", lit("extract_data"))), when(atom("offers_action", v("btn", "nodeId"), lit("next_page")))],
      { action: "next_page", target: v("btn", "nodeId") },
      { supportCount: 5 }
    ),
    mkRule(
      "l2.open-item",
      [
        when(atom("active_goal_kind", lit("for_each"))),
        when(atom("input_binding", lit("targetQuery"), v("q", "string"))),
        when(atom("matches_query", v("item", "nodeId"), v("q", "string"))),
        when(atom("offers_action", v("item", "nodeId"), lit("click")))
      ],
      { action: "click", target: v("item", "nodeId") }
    ),
    mkRule(
      "l2.return-list",
      [
        when(atom("active_goal_kind", lit("for_each"))),
        when(atom("input_binding", lit("returnToList"), lit(true))),
        when(atom("offers_action", v("ctrl", "nodeId"), lit("back")))
      ],
      { action: "back", target: v("ctrl", "nodeId") }
    )
  ];
  const payload: KnowledgePackDigestInput = {
    schemaVersion: "1.0.0", id: "test.wave22.foreach", version: "0.1.0", name: "Wave 22 Pack",
    layer: "l2_environment", dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id], facts: [], lexicon: [], rules
  };
  return compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, { ...payload, digest: computeKnowledgePackDigest(payload) }], env);
}

function makeOverlappingForEachWorld() {
  type Screen = "batch1" | "batch2" | "detail1" | "detail2";
  let screen: Screen = "batch1";
  let lastBatch: "batch1" | "batch2" = "batch2";
  const viewOf = (): EnvironmentView => {
    if (screen === "batch1") {
      return {
        settled: true,
        context: { screen: "batch1" },
        nodes: [
          { ref: "grid-1", attributes: { role: "list", label: "Batch One" }, actions: ["read_list"] },
          { ref: "next-btn", attributes: { role: "control", label: "Next Batch" }, actions: ["next_page"] }
        ]
      };
    }
    if (screen === "batch2") {
      return {
        settled: true,
        context: { screen: "batch2" },
        nodes: [
          { ref: "grid-2", attributes: { role: "list", label: "Batch Two" }, actions: ["read_list"] },
          { ref: "open-1", attributes: { role: "item", label: "Alpha Unit", href: "neutral://item/1" }, actions: ["click"] },
          { ref: "open-2", attributes: { role: "item", label: "Beta Unit", href: "neutral://item/2" }, actions: ["click"] }
        ]
      };
    }
    const id = screen === "detail1" ? "1" : "2";
    return {
      settled: true,
      context: { screen },
      nodes: [
        { ref: `detail-${id}`, attributes: { role: "panel", label: id === "1" ? "Alpha Detail" : "Beta Detail" }, actions: ["read_list"] },
        { ref: "back-btn", attributes: { role: "control", label: "Return" }, actions: ["back"] }
      ]
    };
  };
  const dispatch = (req: { readonly action: string; readonly targetRef?: string | undefined }) => {
    if (req.action === "next_page") {
      screen = "batch2";
      return { ok: true, view: viewOf() };
    }
    if (req.action === "click") {
      lastBatch = "batch2";
      screen = req.targetRef === "open-1" ? "detail1" : "detail2";
      return { ok: true, view: viewOf() };
    }
    if (req.action === "back") {
      screen = lastBatch;
      return { ok: true, view: viewOf() };
    }
    if (req.action === "read_list") {
      // Source rows intentionally include `specs: null` so auto-splitting cannot tell source from detail rows.
      if (screen === "batch1") {
        return { ok: true, view: viewOf(), data: { rows: [{ title: "Alpha Unit", price: "$10", specs: null, url: "neutral://item/1" }], coverage: { more: true } } };
      }
      if (screen === "batch2") {
        return { ok: true, view: viewOf(), data: { rows: [{ title: "Beta Unit", price: "$20", specs: null, url: "neutral://item/2" }], coverage: { more: false } } };
      }
      if (screen === "detail1") {
        return { ok: true, view: viewOf(), data: { rows: [{ title: "Alpha Unit", specs: "Steel 300W" }] } };
      }
      return { ok: true, view: viewOf(), data: { rows: [{ title: "Beta Unit", specs: "Steel 500W" }] } };
    }
    return { ok: false, error: `Unexpected action ${req.action}` };
  };
  return { getView: viewOf, dispatch };
}

const overlappingForEachGoal: ForEachGoalSpec = {
  id: "fe-wave22-split",
  kind: "for_each",
  limit: 2,
  source: { id: "src", kind: "extract_data", fields: ["title", "price"] },
  itemGoal: { id: "item", kind: "extract_data", fields: ["title", "specs"] }
};

describe("Wave 22: sourceDataEndIndex propagation from driver to runFluxNode output shaping", () => {
  it("exposes outcome.sourceDataEndIndex on achieved for_each runs and omits it on non-for_each runs", async () => {
    const env = makeForEachEnv();
    const kb = makeForEachKb(env);
    const world = makeOverlappingForEachWorld();

    const outcome = await runSymbolicFluxNode({
      environment: env, kb, goal: overlappingForEachGoal,
      options: { reasoner: "symbolic", recordings: false, offlineEngine: false, teacherOnGap: "off" },
      getView: world.getView, dispatch: world.dispatch
    });

    expect(outcome.status).toBe("achieved");
    expect(outcome.sourceDataEndIndex).toBe(2);
    expect(outcome.dataReturned).toHaveLength(4);

    // Without sourceDataEndIndex, auto-splitting fails on overlapping `specs: null`, drops the
    // source batches, and loses the `price` column altogether.
    const unsplit = shapeSymbolicRunOutputs(outcome.dataReturned, { goal: overlappingForEachGoal, kb }) as {
      batchesRead: number; columns: string[]; rows: Array<Record<string, string | null>>;
    };
    expect(unsplit.batchesRead).toBe(4);
    expect(unsplit.columns).toEqual(["title", "specs"]);
    expect(unsplit.rows).toEqual([
      { title: "Alpha Unit", specs: "Steel 300W" },
      { title: "Beta Unit", specs: "Steel 500W" }
    ]);

    // Non-for_each run must not emit a spurious sourceDataEndIndex.
    const plainOutcome = await runSymbolicFluxNode({
      environment: env, kb,
      goal: { id: "plain-extract", kind: "extract_data", fields: ["title"] },
      options: { reasoner: "symbolic", recordings: false, offlineEngine: false, teacherOnGap: "off" },
      getView: () => ({
        settled: true, context: { screen: "batch2" },
        nodes: [{ ref: "grid-2", attributes: { role: "list", label: "Batch Two" }, actions: ["read_list"] }]
      }),
      dispatch: () => ({ ok: true, data: { rows: [{ title: "Alpha Unit" }], coverage: { more: false } } })
    });
    expect(plainOutcome.status).toBe("achieved");
    expect(plainOutcome.sourceDataEndIndex).toBeUndefined();
  });

  it("forwards outcome.sourceDataEndIndex through runFluxNodeSymbolic into shapeSymbolicRunOutputs for clean for_each merging", async () => {
    const env = makeForEachEnv();
    const kb = makeForEachKb(env);
    const world = makeOverlappingForEachWorld();
    const specInput: FluxNodeSpecInput = {
      name: "catalog.drilldown",
      runtime: "neutral",
      goal: "Collect item title, price, and specs across batches.",
      goalSpec: overlappingForEachGoal,
      start: "neutral://batch1",
      scope: { acts: [] },
      outputs: {
        type: "object",
        properties: {
          columns: { type: "array", items: { type: "string" } },
          rows: {
            type: "array",
            items: {
              type: "object",
              properties: { title: { type: "string" }, price: { type: "string" }, specs: { type: "string" } },
              required: ["title", "price", "specs"]
            }
          },
          totalRows: { type: "number" },
          batchesRead: { type: "number" }
        },
        required: ["columns", "rows", "totalRows", "batchesRead"]
      },
      hasCheck: false,
      options: { reasoner: "symbolic", offlineEngine: true, recordings: true }
    };
    const parsedSpec = parseFluxNodeSpec(specInput);
    expect(parsedSpec.ok).toBe(true);
    if (!parsedSpec.ok) return;

    const registered: FluxNodeSymbolicRunInput["registered"] = {
      name: parsedSpec.value.name, specHash: "b".repeat(64), spec: parsedSpec.value,
      projectId: "proj.wave22", flowId: "flow.wave22", flowPath: "nodes/catalog/drilldown", registeredAt: 1_000
    };
    let nextId = 0;
    const fakeRun = {
      runId: "fnr-wave22-1",
      target: { name: registered.name, specHash: registered.specHash, projectId: registered.projectId, flowId: registered.flowId, flowPath: registered.flowPath },
      startedAt: 1_500,
      stopRequested: false,
      stoppedByPerson: false,
      carried: { inputs: {} },
      tell: () => undefined,
      stop: () => undefined,
      nextEventId: () => `evt-${String(++nextId)}`,
      waitFor: async () => undefined
    } as unknown as FluxNodeSymbolicRunInput["run"];
    const resolvedOptions: FluxNodeSymbolicRunInput["options"] = {
      mode: "explore", reasoner: "symbolic", offlineEngine: true, recordings: true,
      teacherOnGap: "off", retries: 0, judge: "off", budgetUsd: 0, prediction: "off"
    };

    const { result } = await runFluxNodeSymbolic({
      context: {
        flows: { instruct: vi.fn(async () => undefined) },
        now: () => 2_000,
        symbolic: {
          prepare: () => ({
            environment: env, kb,
            getView: world.getView,
            dispatch: world.dispatch,
            verifyOffline: (recordings) => ({ ok: true, checkedSteps: recordings.length })
          })
        }
      },
      run: fakeRun,
      registered,
      on: registered,
      spec: parsedSpec.value,
      goalText: parsedSpec.value.goal,
      strippedInputs: {},
      secretNames: [],
      secretValues: {},
      callerLayers: {},
      resolvedSettings: {} as FluxNodeSymbolicRunInput["resolvedSettings"],
      frame: { nodeAttempts: 1 },
      options: resolvedOptions,
      resolvedOverrides: {
        retryWaits: {}, deadlines: {}, prompts: {}, tools: {}, judgeCriteria: [], models: {},
        repeatPolicy: { mode: "strict" }
      } as unknown as FluxNodeSymbolicRunInput["resolvedOverrides"],
      actScope: "scope.wave22",
      offlineSettings: {
        recordings: { value: true, setBy: "default" },
        offlineEngine: { value: true, setBy: "default" }
      },
      pinned: undefined,
      resumeHandle: "resume_handle_wave22_0001",
      judgeDigest: "j".repeat(64)
    });
    expect(parseFluxNodeRunResult(result)).toMatchObject({ ok: true });
    expect(result.status).toBe("achieved");
    expect(result.verdict).toEqual({ label: "confirmed", by: "type" });
    expect(result.outputs).toEqual({
      columns: ["title", "price", "specs"],
      rows: [
        { title: "Alpha Unit", price: "$10", specs: "Steel 300W" },
        { title: "Beta Unit", price: "$20", specs: "Steel 500W" }
      ],
      totalRows: 2,
      rawRecordCount: 4,
      dedupedRemoved: 0,
      batchesRead: 2
    });
  });
});

describe("Wave 22: schema-aligner ranks active/sale prices above compare-at/list prices", () => {
  const aliasIndex = buildFieldAliasIndex({ kb: compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0], makeForEachEnv()) });

  const rankingCases: readonly (readonly [string, string, string])[] = [
    ["list_price", "sale_price", "sale_price"],
    ["compare_at_price", "current_price", "current_price"],
    ["original_price", "now_price", "now_price"],
    ["orig_price", "final_price", "final_price"],
    ["was_price", "discount_price", "discount_price"],
    ["old_price", "offer_price", "offer_price"],
    ["prev_price", "promo_price", "promo_price"],
    ["previous_price", "discounted_price", "discounted_price"],
    ["msrp_price", "effective_price", "effective_price"],
    ["rrp_price", "member_price", "member_price"],
    ["regular_price", "deal_price", "deal_price"],
    ["reg_price", "actual_price", "actual_price"],
    ["retail_price", "special_price", "special_price"],
    ["struck_price", "sale_price", "sale_price"],
    ["strikethrough_price", "sale_price", "sale_price"],
    ["strike_price", "sale_price", "sale_price"],
    ["base_price", "sale_price", "sale_price"],
    ["standard_price", "sale_price", "sale_price"],
    ["before_price", "sale_price", "sale_price"],
    ["initial_price", "sale_price", "sale_price"],
    ["suggested_price", "sale_price", "sale_price"],
    ["msrp", "sale_price", "sale_price"],
    ["price", "sale_price", "sale_price"],
    ["c_card_compare_at_price", "c_card_price_2", "c_card_price_2"],
    ["c_list_was_price", "c_list_price", "c_list_price"],
    ["c_card_list_price", "c_card_price", "c_card_price"]
  ];

  it.each(rankingCases)("aligns generic 'price' to %s vs %s -> %s regardless of key order", (compareKey, activeKey, expected) => {
    const rowsA: JsonObject[] = [
      { title: "Unit A", [compareKey]: "$529.99", [activeKey]: "$399.99" },
      { title: "Unit B", [compareKey]: "$449.99", [activeKey]: "$349.99" },
      { title: "Unit C", [compareKey]: "$619.99", [activeKey]: "$499.99" }
    ];
    const rowsB: JsonObject[] = rowsA.map((row) => Object.fromEntries(Object.entries(row).reverse()));

    expect(alignBatchSchema(["title", "price"], rowsA, aliasIndex).fieldToKey.get("price")).toBe(expected);
    expect(alignBatchSchema(["title", "price"], rowsB, aliasIndex).fieldToKey.get("price")).toBe(expected);
  });

  it("handles joint Hungarian assignment with explicit compare-at targets and preserves price/sale_price identity", () => {
    const listAndSale: JsonObject[] = [
      { title: "Unit A", list_price: "$529.99", sale_price: "$399.99" },
      { title: "Unit B", list_price: "$449.99", sale_price: "$349.99" }
    ];
    expect(Object.fromEntries(alignBatchSchema(["title", "price", "list_price"], listAndSale, aliasIndex).fieldToKey)).toEqual({
      title: "title", price: "sale_price", list_price: "list_price"
    });

    const multiCompare: JsonObject[] = [
      { title: "Unit A", original_price: "$529.99", msrp: "$549.99", current_price: "$399.99" },
      { title: "Unit B", original_price: "$449.99", msrp: "$469.99", current_price: "$349.99" }
    ];
    expect(Object.fromEntries(alignBatchSchema(["title", "price", "original_price", "msrp"], multiCompare, aliasIndex).fieldToKey)).toEqual({
      title: "title", price: "current_price", original_price: "original_price", msrp: "msrp"
    });

    const compareAndExact: JsonObject[] = [
      { price: "$529.99", compare_at_price: "$629.99", sale_price: "$399.99" },
      { price: "$429.99", compare_at_price: "$529.99", sale_price: "$299.99" }
    ];
    expect(Object.fromEntries(alignBatchSchema(["price", "compare_at_price"], compareAndExact, aliasIndex).fieldToKey)).toEqual({
      price: "sale_price", compare_at_price: "compare_at_price"
    });

    // When both `price` and `sale_price` are requested together, each keeps its own column.
    const bothRequested: JsonObject[] = [
      { price: "$529.99", sale_price: "$399.99" },
      { price: "$429.99", sale_price: "$299.99" }
    ];
    expect(Object.fromEntries(alignBatchSchema(["price", "sale_price"], bothRequested, aliasIndex).fieldToKey)).toEqual({
      price: "price", sale_price: "sale_price"
    });

    // Single explicit compare-at targets align cleanly without penalty.
    for (const explicitTarget of ["list_price", "msrp", "original_price", "was_price", "regular_price", "base_price"] as const) {
      const rows: JsonObject[] = [
        { [explicitTarget]: "$529.99", sale_price: "$399.99" },
        { [explicitTarget]: "$429.99", sale_price: "$299.99" }
      ];
      expect(alignBatchSchema([explicitTarget], rows, aliasIndex).fieldToKey.get(explicitTarget)).toBe(explicitTarget);
    }
  });

  it("ranks value-labeled and plain-numeric active columns above compare-at columns and handles sparse sales", () => {
    expect(alignBatchSchema(["price"], [{ c_price_1: "Was $529.99", c_price_2: "$399.99" }], aliasIndex).fieldToKey.get("price")).toBe("c_price_2");
    expect(alignBatchSchema(["price"], [{ c_price_1: "MSRP $529.99", c_price_2: "Sale $399.99" }], aliasIndex).fieldToKey.get("price")).toBe("c_price_2");
    expect(alignBatchSchema(["price"], [{ price: "Was $529.99", c_price_2: "Sale $399.99" }], aliasIndex).fieldToKey.get("price")).toBe("c_price_2");
    expect(alignBatchSchema(["price"], [{ col_1: "MSRP $529.99", col_2: "Sale $399.99" }], aliasIndex).fieldToKey.get("price")).toBe("col_2");
    expect(alignBatchSchema(["price"], [{ list_price: "529.99", sale_price: "399.99" }], aliasIndex).fieldToKey.get("price")).toBe("sale_price");

    // Sparse sale column: aligner picks sale_price, extractor falls back to list_price for null rows.
    const sparseRows: JsonObject[] = [
      { title: "Unit A", list_price: "$529.99", sale_price: "$399.99" },
      { title: "Unit B", list_price: "$449.99", sale_price: null }
    ];
    expect(alignBatchSchema(["title", "price"], sparseRows, aliasIndex).fieldToKey.get("price")).toBe("sale_price");
    const shaped = extractAndShapeRecords({
      goal: { id: "g-sparse", kind: "extract_data", fields: ["title", "price"] },
      payloads: [{ rows: sparseRows }]
    });
    expect(shaped.rows).toEqual([
      { title: "Unit A", price: "$399.99" },
      { title: "Unit B", price: "$449.99" }
    ]);
  });

  it("keeps single compare-at price fallbacks (including msrp without aliases) and rejects decoys", () => {
    for (const singleKey of ["list_price", "compare_at_price", "original_price", "was_price", "struck_price", "msrp"] as const) {
      const rows: JsonObject[] = [{ title: "Unit A", [singleKey]: "$529.99" }];
      expect(alignBatchSchema(["title", "price"], rows).fieldToKey.get("price"), singleKey).toBe(singleKey);
    }

    expect(alignBatchSchema(["price"], [{ price: "$529.99", sale_price: "On sale now!" }], aliasIndex).fieldToKey.get("price")).toBe("price");
    expect(alignBatchSchema(["price"], [{ price: "$529.99", discount_price: "25% off" }], aliasIndex).fieldToKey.get("price")).toBe("price");
    expect(alignBatchSchema(["price"], [{ compare_at_price: "$529.99", sale_price: "On sale now!" }], aliasIndex).fieldToKey.get("price")).toBe("compare_at_price");
    expect(alignBatchSchema(["price"], [{ price: "$399.99", compare_at_price: "$529.99" }], aliasIndex).fieldToKey.get("price")).toBe("price");
    expect(alignBatchSchema(["price"], [{ price: "$399.99", sale_badge: "Sale $10 off" }], aliasIndex).fieldToKey.get("price")).toBe("price");
    expect(alignBatchSchema(["price"], [{ price: "$529.99", discount_amount: "$130.00" }], aliasIndex).fieldToKey.get("price")).toBe("price");
    expect(alignBatchSchema(["price"], [{ "data-sale-price": "$199.99", list_price: "$529.99" }], aliasIndex).fieldToKey.get("price")).toBe("list_price");
    expect(alignBatchSchema(["price"], [{ price: "$399.99", sale_was_price: "$629.99" }], aliasIndex).fieldToKey.get("price")).toBe("price");
  });
});
