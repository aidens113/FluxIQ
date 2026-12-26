import { describe, expect, it } from "vitest";
import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
import type {
  ActionSafetyLevel, ConditionClause, ConnectionRule, FactAtom, FactTerm,
  ForEachGoalSpec, GoalSpec, KnowledgeFact, KnowledgePackDigestInput, TransitionRule
} from "@fluxiq/contracts/connections";
import { defineEnvironment, environmentNodeId, z, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { groundAttributeText } from "../../grounding/index.ts";
import { buildActiveGoalKindFact, runStratifiedInference } from "../../inference/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import {
  decideNextSymbolicStep, extractAndShapeRecords, extractForEachSourceItems,
  resolveRecordFieldValue, shapeSymbolicRunOutputs
} from "../../planner/index.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";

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
  supportIds: ["wave21"], logicalCounterexampleIds: [], source: "wave21"
});
const mkFact = (id: string, stratum: number, clauses: readonly ConditionClause[], assert: FactAtom): ConnectionRule => ({
  kind: "fact", id, name: id, stratum, layer: "l2_environment", evidenceGrade: "validated",
  provenance: prov(clauses.length, 4), when: [...clauses], assert, assertTruth: "true", enabled: true
});
const mkRule = (
  id: string, clauses: readonly ConditionClause[], action: TransitionRule["do"],
  opts: { safety?: ActionSafetyLevel; supportCount?: number } = {}
): TransitionRule => ({
  kind: "transition", id, name: id, layer: "l2_environment", evidenceGrade: "validated",
  provenance: prov(clauses.length, opts.supportCount ?? 5), when: [...clauses], do: action,
  expect: [], safety: opts.safety ?? "read_only", enabled: true
});

function makeEnv() {
  return defineEnvironment({
    id: "wave21-neutral-env", title: "Wave 21 Neutral Env", runtime: "neutral",
    attributes: {
      role: { weight: 3, compare: "exact" }, kind: { weight: 2, compare: "exact" },
      label: { weight: 4, compare: "text" }, href: { weight: 2, compare: "exact" },
      status: { state: true }
    },
    identity: { idFrom: ["role", "label", "href"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
    actions: {
      read_list: { description: "Read rows.", params: z.object({ target: environmentNodeId() }), returns: "data", repeatable: true },
      click: { description: "Open item.", params: z.object({ target: environmentNodeId() }), returns: "view", explorable: true },
      apply: { description: "Apply change.", params: z.object({ target: environmentNodeId() }), returns: "view" }
    },
    guidance: { instructions: "Neutral test environment." },
    words: { view: "screen", node: "item" }
  });
}

function makeKb(env: ReturnType<typeof makeEnv>, rules: readonly ConnectionRule[]) {
  const payload: KnowledgePackDigestInput = {
    schemaVersion: "1.0.0", id: "test.wave21.polish", version: "0.1.0", name: "Wave 21 Pack",
    layer: "l2_environment", dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id], facts: [], lexicon: [], rules: [...rules]
  };
  return compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, { ...payload, digest: computeKnowledgePackDigest(payload) }], env);
}

function buildWm(env: ReturnType<typeof makeEnv>, kb: ReturnType<typeof makeKb>, view: EnvironmentView) {
  return ingestEnvironmentView({
    environment: env, view, lexicon: kb.lexicon,
    groundText: (input) => groundAttributeText({ ...input, lexicon: kb.lexicon }),
    viewSequence: 0, observedAtMs: 1_000
  });
}

const hasDerived = (
  facts: readonly { readonly predicate: string; readonly args: readonly FactTerm[] }[],
  predicate: string,
  expectedLit: string
): boolean =>
  facts.some(
    (fact) =>
      fact.predicate === predicate &&
      fact.args.length === 1 &&
      fact.args[0]?.kind === "literal" &&
      fact.args[0].value === expectedLit
  );

describe("Wave 21: active_goal_kind inference wiring and cache soundness", () => {
  const env = makeEnv();
  const baseView: EnvironmentView = {
    settled: true,
    context: { screen: "catalog" },
    nodes: [
      { ref: "grid", attributes: { role: "list", label: "Catalog Grid", status: "ready" }, actions: ["read_list"] },
      { ref: "item-1", attributes: { role: "link", kind: "link", label: "Item Alpha", href: "https://e.test/1" }, actions: ["click"] },
      { ref: "btn", attributes: { role: "control", label: "Apply" }, actions: ["apply"] }
    ]
  };

  const goalKindRules: readonly ConnectionRule[] = [
    mkFact("l2.inv.catalog-present", 0, [when(atom("node_attr", v("n", "nodeId"), lit("status"), lit("ready")))], atom("catalog_ready", lit("yes"))),
    mkFact("l2.gk.extract", 0, [when(atom("active_goal_kind", lit("extract_data")))], atom("read_only_extract_step", lit("yes"))),
    mkFact("l2.gk.extract.mode", 1, [when(atom("read_only_extract_step", lit("yes"))), when(atom("catalog_ready", lit("yes")))], atom("effective_mode", lit("passive_extract"))),
    mkFact("l2.gk.achieve", 0, [when(atom("active_goal_kind", lit("achieve_facts")))], atom("step_ready_for_achieve", lit("yes"))),
    mkFact("l2.gk.not-extract", 0, [when(atom("active_goal_kind", lit("extract_data")), "unknown")], atom("non_extract_goal", lit("yes"))),
    mkFact("l2.gk.foreach", 0, [when(atom("active_goal_kind", lit("for_each")))], atom("iteration_mode", lit("active"))),
    mkFact("l2.gk.extra-join", 0, [when(atom("extra_flag", lit("on"))), when(atom("active_goal_kind", lit("extract_data")))], atom("extra_extract_ok", lit("yes"))),
    mkRule(
      "l2.read-when-passive",
      [when(atom("effective_mode", lit("passive_extract"))), when(atom("offers_action", v("list", "nodeId"), lit("read_list")))],
      { action: "read_list", target: v("list", "nodeId") },
      { supportCount: 20 }
    ),
    mkRule(
      "l2.open-when-iterating",
      [
        when(atom("iteration_mode", lit("active"))),
        when(atom("input_binding", lit("targetQuery"), v("q", "string"))),
        when(atom("matches_query", v("item", "nodeId"), v("q", "string"))),
        when(atom("offers_action", v("item", "nodeId"), lit("click")))
      ],
      { action: "click", target: v("item", "nodeId") }
    )
  ];

  it("keeps invariant cache sound across alternating activeGoalKind values and extraFacts", () => {
    const kb = makeKb(env, goalKindRules);
    const wm = buildWm(env, kb, baseView);
    const frozenExtra: readonly KnowledgeFact[] = Object.freeze([
      {
        id: "caller:extra_flag:on",
        predicate: "extra_flag",
        args: [{ kind: "literal", value: "on" }],
        layer: "l3_task",
        evidenceGrade: "observed_fact",
        source: "test"
      }
    ]);

    const extractState = runStratifiedInference({ kb, workingMemory: wm, activeGoalKind: "extract_data" });
    expect(hasDerived(extractState.derivedFacts, "catalog_ready", "yes")).toBe(true);
    expect(hasDerived(extractState.derivedFacts, "read_only_extract_step", "yes")).toBe(true);
    expect(hasDerived(extractState.derivedFacts, "effective_mode", "passive_extract")).toBe(true);
    expect(hasDerived(extractState.derivedFacts, "step_ready_for_achieve", "yes")).toBe(false);
    expect(hasDerived(extractState.derivedFacts, "non_extract_goal", "yes")).toBe(false);

    // Same (kb, wm) switched to achieve_facts must NOT leak extract_data derivations.
    const achieveState = runStratifiedInference({ kb, workingMemory: wm, activeGoalKind: "achieve_facts" });
    expect(hasDerived(achieveState.derivedFacts, "catalog_ready", "yes")).toBe(true);
    expect(hasDerived(achieveState.derivedFacts, "step_ready_for_achieve", "yes")).toBe(true);
    expect(hasDerived(achieveState.derivedFacts, "non_extract_goal", "yes")).toBe(true);
    expect(hasDerived(achieveState.derivedFacts, "read_only_extract_step", "yes")).toBe(false);
    expect(hasDerived(achieveState.derivedFacts, "effective_mode", "passive_extract")).toBe(false);

    // Stale active_goal_kind in extraFacts is replaced rather than duplicated or retained.
    const overridden = runStratifiedInference({
      kb,
      workingMemory: wm,
      extraFacts: Object.freeze([...frozenExtra, buildActiveGoalKindFact("achieve_facts")]),
      activeGoalKind: "extract_data"
    });
    expect(overridden.extraFacts.filter((fact) => fact.predicate === "active_goal_kind")).toHaveLength(1);
    expect(hasDerived(overridden.derivedFacts, "extra_extract_ok", "yes")).toBe(true);
    expect(hasDerived(overridden.derivedFacts, "step_ready_for_achieve", "yes")).toBe(false);

    // Frozen extraFacts without active_goal_kind remain isolated from the plain call.
    const withExtraAchieve = runStratifiedInference({
      kb, workingMemory: wm, extraFacts: frozenExtra, activeGoalKind: "achieve_facts"
    });
    expect(hasDerived(withExtraAchieve.derivedFacts, "extra_extract_ok", "yes")).toBe(false);
    expect(hasDerived(withExtraAchieve.derivedFacts, "step_ready_for_achieve", "yes")).toBe(true);
  });

  it("wires active_goal_kind into resolve.ts for extract_data, sequence latching, and for_each phases", () => {
    const kb = makeKb(env, goalKindRules);
    const wm = buildWm(env, kb, baseView);
    // Intentionally omit activeGoalKind from initial inference (matching session.ts / driver.ts callers).
    const baseInf = runStratifiedInference({ kb, workingMemory: wm });
    expect(hasDerived(baseInf.derivedFacts, "effective_mode", "passive_extract")).toBe(false);

    const extractGoal: GoalSpec = { id: "g-extract", kind: "extract_data", fields: ["title"] };
    const extractDecision = decideNextSymbolicStep({ kb, environment: env, workingMemory: wm, inferenceState: baseInf, goal: extractGoal, nowMs: 1_000 });
    expect(extractDecision.status).toBe("act");
    expect(extractDecision.action?.action).toBe("read_list");
    expect(extractDecision.proofTree.winner?.ruleId).toBe("l2.read-when-passive");

    // Sequence step 0 requires a fact derived ONLY under active_goal_kind("achieve_facts"),
    // then latches and activates step 1 requiring a fact derived ONLY under active_goal_kind("extract_data").
    const seqGoal: GoalSpec = {
      id: "g-seq", kind: "sequence", latchCompleted: true,
      steps: [
        { id: "s0", kind: "achieve_facts", facts: [when(atom("step_ready_for_achieve", lit("yes")))] },
        { id: "s1", kind: "extract_data", fields: ["title"] }
      ]
    };
    const seqDecision = decideNextSymbolicStep({ kb, environment: env, workingMemory: wm, inferenceState: baseInf, goal: seqGoal, nowMs: 1_000 });
    expect(seqDecision.status).toBe("act");
    expect(seqDecision.latchedStepIndices?.has(0)).toBe(true);
    expect(seqDecision.proofTree.winner?.ruleId).toBe("l2.read-when-passive");

    // for_each open_next_item triggers active_goal_kind("for_each") -> iteration_mode("active").
    const forEachGoal: ForEachGoalSpec = {
      id: "g-fe", kind: "for_each", limit: 1,
      source: { id: "src", kind: "extract_data", fields: ["title"] },
      itemGoal: { id: "item", kind: "extract_data", fields: ["specs"] }
    };
    const feDecision = decideNextSymbolicStep({
      kb, environment: env, workingMemory: wm, inferenceState: baseInf, goal: forEachGoal,
      dataReturned: [{ rows: [{ title: "Item Alpha", url: "https://e.test/1" }], coverage: { more: false } }],
      nowMs: 2_000
    });
    expect(feDecision.status).toBe("act");
    expect(feDecision.forEachAction).toBe("open_next_item");
    expect(feDecision.proofTree.winner?.ruleId).toBe("l2.open-when-iterating");
  });
});

describe("Wave 21: shapeSymbolicRunOutputs forwards sourceDataEndIndex", () => {
  it("uses explicit sourceDataEndIndex when overlapping source/detail schemas defeat auto-splitting", () => {
    const goal: ForEachGoalSpec = {
      id: "fe-explicit-split", kind: "for_each", limit: 2,
      source: { id: "src", kind: "extract_data", fields: ["title", "price"] },
      itemGoal: { id: "item", kind: "extract_data", fields: ["title", "price", "specs"] }
    };
    // Batch 0 already carries `specs: null`, so auto-split sees `specs` in leadRows and falls
    // back to extractAndShapeRecords (emitting 4 unmerged rows); explicit sourceDataEndIndex: 2
    // cleanly merges source price + detail specs into 2 complete rows.
    const dataReturned = [
      { rows: [{ title: "Alpha", price: "$10", specs: null }] },
      { rows: [{ title: "Beta", price: "$20", specs: null }] },
      { rows: [{ title: "Alpha", specs: "Steel 300W" }] },
      { rows: [{ title: "Beta", specs: "Steel 500W" }] }
    ];

    const autoShaped = shapeSymbolicRunOutputs(dataReturned, { goal }) as {
      batchesRead: number;
      rows: Array<Record<string, string | null>>;
    };
    expect(autoShaped.batchesRead).toBe(4);
    expect(autoShaped.rows).toEqual([
      { title: "Alpha", price: "$10", specs: null },
      { title: "Beta", price: "$20", specs: null },
      { title: "Alpha", price: null, specs: "Steel 300W" },
      { title: "Beta", price: null, specs: "Steel 500W" }
    ]);

    const explicitShaped = shapeSymbolicRunOutputs(dataReturned, { goal, sourceDataEndIndex: 2 }) as {
      batchesRead: number;
      columns: string[];
      rows: Array<Record<string, string | null>>;
    };
    expect(explicitShaped.batchesRead).toBe(2);
    expect(explicitShaped.columns).toEqual(["title", "price", "specs"]);
    expect(explicitShaped.rows).toEqual([
      { title: "Alpha", price: "$10", specs: "Steel 300W" },
      { title: "Beta", price: "$20", specs: "Steel 500W" }
    ]);
  });
});

describe("Wave 21: for-each-items SKU/title deduplication", () => {
  it("preserves all 9 distinct SKUs when rows share parent address, id, ref, or title", () => {
    const sharedAddressRows = Array.from({ length: 9 }, (_, i) => ({
      id: "shared-parent-card",
      ref: "card-group",
      "data-sku-id": `KSM150-${String(i + 1)}`,
      title: "Stand Mixer",
      url: "https://catalog.example/stand-mixer"
    }));
    const itemsFromSharedParent = extractForEachSourceItems([{ rows: sharedAddressRows }]);
    expect(itemsFromSharedParent).toHaveLength(9);
    expect(itemsFromSharedParent.map((item) => item.itemId)).toEqual(
      Array.from({ length: 9 }, (_, i) => `KSM150-${String(i + 1)}`)
    );

    const prefixedSkuRows = Array.from({ length: 9 }, (_, i) => ({
      c_card_data_sku_id: 1001 + i,
      title: "Stand Mixer",
      url: "https://catalog.example/stand-mixer"
    }));
    const itemsFromPrefixedSku = extractForEachSourceItems([{ rows: prefixedSkuRows }]);
    expect(itemsFromPrefixedSku).toHaveLength(9);
    expect(itemsFromPrefixedSku.map((item) => item.itemId)).toEqual(
      Array.from({ length: 9 }, (_, i) => String(1001 + i))
    );

    // Distinct titles sharing a parent ref/id must NOT collapse to 1 item.
    const distinctTitleRows = Array.from({ length: 9 }, (_, i) => ({
      id: "group-a",
      ref: "group-ref",
      title: `Mixer Finish ${String(i + 1)}`,
      url: "https://catalog.example/stand-mixer"
    }));
    const itemsFromTitles = extractForEachSourceItems([{ rows: distinctTitleRows }]);
    expect(itemsFromTitles).toHaveLength(9);
    expect(itemsFromTitles.map((item) => item.label)).toEqual(
      Array.from({ length: 9 }, (_, i) => `Mixer Finish ${String(i + 1)}`)
    );
  });

  it("still collapses true duplicates and avoids cross-group itemId collisions", () => {
    const withDuplicates = [
      ...Array.from({ length: 9 }, (_, i) => ({ id: "p", sku: `SKU-${String(i + 1)}`, title: "Mixer", url: "https://catalog.example/m" })),
      { id: "p", sku: "SKU-1", title: "Mixer", url: "https://catalog.example/m" },
      { id: "p", sku: "SKU-4", title: "Mixer", url: "https://catalog.example/m" }
    ];
    expect(extractForEachSourceItems([{ rows: withDuplicates }])).toHaveLength(9);

    // Standalone id "S1" must not collide with parent "p" variant whose sku is also "S1".
    const crossGroup = extractForEachSourceItems([{
      rows: [
        { id: "S1", title: "Standalone" },
        { id: "p", sku: "S1", title: "Variant 1" },
        { id: "p", sku: "S2", title: "Variant 2" }
      ]
    }]);
    expect(crossGroup).toHaveLength(3);
    expect(new Set(crossGroup.map((item) => item.itemId)).size).toBe(3);

    // Multi-key refinement keeps all 3 distinct combinations while dropping the exact duplicate.
    const multiKey = extractForEachSourceItems([{
      rows: [
        { id: "g", sku: "S1", title: "Red" },
        { id: "g", sku: "S1", title: "Blue" },
        { id: "g", sku: "S2", title: "Red" },
        { id: "g", sku: "S1", title: "Red" }
      ]
    }]);
    expect(multiKey).toHaveLength(3);
    expect(new Set(multiKey.map((item) => item.itemId)).size).toBe(3);
  });
});

describe("Wave 21: multi-price tie-breaking prefers active/sale price over compare-at/list price", () => {
  const cases: readonly (readonly [string, Record<string, string>, string])[] = [
    ["list_price vs sale_price", { list_price: "$529.99", sale_price: "$399.99" }, "$399.99"],
    ["sale_price vs list_price", { sale_price: "$399.99", list_price: "$529.99" }, "$399.99"],
    ["compare_at_price vs current_price", { compare_at_price: "$529.99", current_price: "$399.99" }, "$399.99"],
    ["original_price vs now_price", { original_price: "$529.99", now_price: "$399.99" }, "$399.99"],
    ["was_price vs discount_price", { was_price: "$529.99", discount_price: "$399.99" }, "$399.99"],
    ["old_price vs final_price", { old_price: "$529.99", final_price: "$399.99" }, "$399.99"],
    ["msrp_price vs offer_price", { msrp_price: "$529.99", offer_price: "$399.99" }, "$399.99"],
    ["struck_price vs promo_price", { struck_price: "$529.99", promo_price: "$399.99" }, "$399.99"],
    ["c_card_compare_at_price vs c_card_price_2", { c_card_compare_at_price: "$529.99", c_card_price_2: "$399.99" }, "$399.99"],
    ["c_card_list_price vs c_card_price", { c_card_list_price: "$529.99", c_card_price: "$399.99" }, "$399.99"],
    ["exact price vs sale_price", { price: "$529.99", sale_price: "$399.99" }, "$399.99"],
    ["value-labeled Was vs unlabeled", { c_price_1: "Was $529.99", c_price_2: "$399.99" }, "$399.99"],
    ["value-labeled MSRP vs Sale", { c_price_1: "MSRP $529.99", c_price_2: "Sale $399.99" }, "Sale $399.99"],
    ["c_list_price vs c_list_was_price", { c_list_was_price: "$529.99", c_list_price: "$399.99" }, "$399.99"]
  ];

  it.each(cases)("resolveRecordFieldValue prefers active price for %s", (_label, record, expected) => {
    const resolved = resolveRecordFieldValue(record, "price");
    expect(resolved.found).toBe(true);
    expect(resolved.value).toBe(expected);
  });

  it("extractAndShapeRecords bypasses compare-at schema alignment in favor of active sale price", () => {
    const shaped = extractAndShapeRecords({
      goal: { id: "g-price", kind: "extract_data", fields: ["title", "price"] },
      payloads: [{
        rows: [
          { title: "Stand Mixer A", list_price: "$529.99", sale_price: "$399.99" },
          { title: "Stand Mixer B", compare_at_price: "$449.99", current_price: "$349.99" }
        ]
      }]
    });
    expect(shaped.rows).toEqual([
      { title: "Stand Mixer A", price: "$399.99" },
      { title: "Stand Mixer B", price: "$349.99" }
    ]);
  });

  it("preserves explicit list_price requests, single compare-at columns, and rejects non-numeric/percent decoys", () => {
    expect(resolveRecordFieldValue({ list_price: "$529.99", sale_price: "$399.99" }, "list_price").value).toBe("$529.99");
    expect(resolveRecordFieldValue({ list_price: "$529.99" }, "price").value).toBe("$529.99");
    expect(resolveRecordFieldValue({ price: "$399.99", compare_at_price: "$529.99" }, "price").value).toBe("$399.99");
    expect(resolveRecordFieldValue({ price: "$529.99", sale_price: "On sale now!" }, "price").value).toBe("$529.99");
    expect(resolveRecordFieldValue({ price: "$529.99", discount_price: "25% off" }, "price").value).toBe("$529.99");
  });
});
