import { describe, expect, it } from "vitest";
import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
import type {
  ConditionClause, ConnectionRule, ExtractDataGoalSpec, FactAtom, FactTerm,
  GoalSpec, KnowledgePackDigestInput, TransitionRule
} from "@fluxiq/contracts/connections";
import { defineEnvironment, environmentNodeId, z, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { groundAttributeText } from "../../grounding/index.ts";
import { runStratifiedInference } from "../../inference/index.ts";
import { compileKnowledgeBase, createInMemoryKbQueryProvider } from "../../knowledge-base/index.ts";
import {
  evaluateGoalSatisfaction,
  runSymbolicBenchmarkLoop,
  runSymbolicSliceLoop
} from "../../planner/index.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";
import { evaluateSortedResultsSequenceStepDegrade, isViewBlockedForSortDegrade } from "../local-sort-fallback.ts";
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
  supportIds: ["wave23"], logicalCounterexampleIds: [], source: "wave23"
});
const mkFact = (id: string, stratum: number, clauses: readonly ConditionClause[], assert: FactAtom): ConnectionRule => ({
  kind: "fact", id, name: id, stratum, layer: "l2_environment", evidenceGrade: "validated",
  provenance: prov(clauses.length, 4), when: [...clauses], assert, assertTruth: "true", enabled: true
});
const mkRule = (
  id: string, clauses: readonly ConditionClause[], action: TransitionRule["do"], supportCount = 5
): TransitionRule => ({
  kind: "transition", id, name: id, layer: "l2_environment", evidenceGrade: "validated",
  provenance: prov(clauses.length, supportCount), when: [...clauses], do: action,
  expect: [], safety: "read_only", enabled: true
});

function makeNeutralEnv() {
  return defineEnvironment({
    id: "wave23-neutral-env", title: "Wave 23 Neutral Env", runtime: "neutral",
    attributes: {
      role: { weight: 3, compare: "exact" }, kind: { weight: 2, compare: "exact" },
      label: { weight: 4, compare: "text" }, status: { state: true },
      zone: { state: true }, layer: { state: true },
      modal: { state: true }, overlay: { state: true },
      blocking: { state: true }, covers: { state: true }, covered: { state: true },
      open: { state: true }, closed: { state: true }, hidden: { state: true },
      loading: { state: true }, busy: { state: true }
    },
    identity: { idFrom: ["role", "label"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
    actions: {
      read_list: { description: "Read rows from a collection.", params: z.object({ target: environmentNodeId() }), returns: "data" },
      read: { description: "Read item details.", params: z.object({ target: environmentNodeId() }), returns: "data", explorable: true },
      activate: { description: "Activate control.", params: z.object({ target: environmentNodeId() }), returns: "view", explorable: true },
      next_page: { description: "Advance to next batch.", params: z.object({ target: environmentNodeId() }), returns: "view" }
    },
    guidance: { instructions: "Neutral symbolic environment for Wave 23 checks." },
    words: { view: "screen", node: "item" }
  });
}

function makeKb(env: ReturnType<typeof makeNeutralEnv>, rules: readonly ConnectionRule[] = []) {
  const payload: KnowledgePackDigestInput = {
    schemaVersion: "1.0.0", id: "test.wave23.core", version: "0.1.0", name: "Wave 23 Pack",
    layer: "l2_environment", dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id], facts: [], lexicon: [], rules: [...rules]
  };
  return compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, { ...payload, digest: computeKnowledgePackDigest(payload) }], env);
}

function buildState(env: ReturnType<typeof makeNeutralEnv>, view: EnvironmentView, rules: readonly ConnectionRule[] = []) {
  const kb = makeKb(env, rules);
  const workingMemory = ingestEnvironmentView({
    environment: env, view, lexicon: kb.lexicon,
    groundText: (input) => groundAttributeText({ ...input, lexicon: kb.lexicon }),
    viewSequence: 0, observedAtMs: 1_000
  });
  const inferenceState = runStratifiedInference({ kb, workingMemory });
  return { kb, workingMemory, inferenceState };
}

const hasActiveGoalKind = (
  extraFacts: readonly { readonly predicate: string; readonly args: readonly FactTerm[] }[],
  expected: string
): boolean =>
  extraFacts.some(
    (fact) =>
      fact.predicate === "active_goal_kind" &&
      fact.args.length === 1 &&
      fact.args[0]?.kind === "literal" &&
      fact.args[0].value === expected
  );

const hasDerived = (
  facts: readonly { readonly predicate: string; readonly args: readonly FactTerm[] }[],
  predicate: string,
  expected: string
): boolean =>
  facts.some(
    (fact) =>
      fact.predicate === predicate &&
      fact.args.length === 1 &&
      fact.args[0]?.kind === "literal" &&
      fact.args[0].value === expected
  );

describe("Wave 23.1: passive non-modal context.dialog / context.overlay tolerance", () => {
  const env = makeNeutralEnv();

  it("unblocks passive non-modal context.dialog and context.overlay when explained by a visible non-blocking overlay node", () => {
    const cartDrawerView: EnvironmentView = {
      settled: true,
      context: { screen: "catalog", dialog: "\"Your Cart 0\"" },
      nodes: [
        { ref: "cart-drawer", attributes: { role: "dialog", label: "Your Cart 0" } },
        { ref: "grid", attributes: { role: "grid", label: "Coffee Collection" }, actions: ["read_list"] }
      ]
    };
    const cartState = buildState(env, cartDrawerView);
    expect(isViewBlockedForSortDegrade(cartState.workingMemory, cartState.inferenceState)).toBe(false);

    const seqGoal: GoalSpec = {
      id: "seq-passive-ctx-dialog",
      kind: "sequence",
      steps: [
        { id: "s-sort", kind: "achieve_facts", facts: [when(atom("view_state", lit("sorted_results")))] },
        {
          id: "s-extract", kind: "extract_data", fields: ["title", "price"],
          extraction: { sort: { field: "price", direction: "asc", applyInEnvironment: true } }
        }
      ]
    };
    const degrade = evaluateSortedResultsSequenceStepDegrade({
      input: { environment: env, kb: cartState.kb, goal: seqGoal, getView: () => cartDrawerView, dispatch: () => ({ ok: true }) },
      decision: {
        status: "knowledge_gap",
        goalEvaluation: { truth: "unknown", details: "waiting", activeSubgoal: seqGoal.steps[0]! },
        latchedStepIndices: new Set(),
        proofTree: {
          id: "p", snapshotId: cartState.workingMemory.snapshotId, modelDigest: cartState.kb.modelDigest,
          stepIndex: 0, decidedAtMs: 1_000, goalId: "s-sort", derivation: [], runnerUps: []
        }
      },
      workingMemory: cartState.workingMemory,
      inferenceState: cartState.inferenceState,
      history: [],
      trackingState: {},
      suppressed: new Set(),
      triedProbeKeys: new Set(),
      triedSortDisclosureNodeIds: new Set(),
      consecutiveNoProgressProbes: 0
    });
    expect(degrade.status).toBe("degrade");

    // Explained by zone: "overlay" or layer: "dialog" (even without role: "dialog")
    const zoneView: EnvironmentView = {
      settled: true,
      context: { overlay: "Saved tray 0" },
      nodes: [{ ref: "tray", attributes: { role: "region", zone: "overlay", label: "Saved tray 0" } }]
    };
    const zoneState = buildState(env, zoneView);
    expect(isViewBlockedForSortDegrade(zoneState.workingMemory, zoneState.inferenceState)).toBe(false);

    const layerView: EnvironmentView = {
      settled: true,
      context: { dialog: "Mini bag" },
      nodes: [{ ref: "bag", attributes: { role: "complementary", layer: "dialog", label: "Mini bag" } }]
    };
    const layerState = buildState(env, layerView);
    expect(isViewBlockedForSortDegrade(layerState.workingMemory, layerState.inferenceState)).toBe(false);

    // Inactive context values do not require an explaining node.
    const inactiveView: EnvironmentView = {
      settled: true,
      context: { dialog: "none", overlay: "false", modal: "", loading: "  " },
      nodes: [{ ref: "grid", attributes: { role: "grid", label: "Items" } }]
    };
    const inactiveState = buildState(env, inactiveView);
    expect(isViewBlockedForSortDegrade(inactiveState.workingMemory, inactiveState.inferenceState)).toBe(false);
  });

  it("still blocks on modal/alertdialog/interstitial/blocking context entries, unexplained dialog/overlay, and modal/loading context", () => {
    const passiveDrawer = { ref: "drawer", attributes: { role: "dialog", label: "Drawer" } };
    const cases: readonly [string, EnvironmentView][] = [
      ["context.dialog contains modal", { settled: true, context: { dialog: "\"Search\" modal" }, nodes: [passiveDrawer] }],
      ["context.overlay contains alertdialog", { settled: true, context: { overlay: "Confirm alertdialog" }, nodes: [{ ref: "ov", attributes: { role: "region", zone: "overlay", label: "Confirm" } }] }],
      ["context.overlay contains interstitial", { settled: true, context: { overlay: "Promo interstitial" }, nodes: [{ ref: "ov", attributes: { role: "overlay", label: "Promo" } }] }],
      ["context.dialog contains blocking", { settled: true, context: { dialog: "Age blocking notice" }, nodes: [passiveDrawer] }],
      ["unexplained context.dialog with no overlay node", { settled: true, context: { dialog: "\"Your Cart 0\"" }, nodes: [{ ref: "grid", attributes: { role: "grid", label: "Items" } }] }],
      ["unexplained context.overlay with no overlay node", { settled: true, context: { overlay: "Side sheet" }, nodes: [{ ref: "grid", attributes: { role: "grid", label: "Items" } }] }],
      ["unexplained context.dialog when only dialog node is hidden", { settled: true, context: { dialog: "\"Your Cart 0\"" }, nodes: [{ ref: "d", attributes: { role: "dialog", label: "Your Cart 0", hidden: true } }] }],
      ["unexplained context.dialog when only dialog node is closed", { settled: true, context: { dialog: "\"Your Cart 0\"" }, nodes: [{ ref: "d", attributes: { role: "dialog", label: "Your Cart 0", closed: true } }] }],
      ["unexplained context.dialog when only dialog node has open: false", { settled: true, context: { dialog: "\"Your Cart 0\"" }, nodes: [{ ref: "d", attributes: { role: "dialog", label: "Your Cart 0", open: false } }] }],
      ["passive drawer plus separate modal node", { settled: true, context: { dialog: "\"Your Cart 0\"" }, nodes: [passiveDrawer, { ref: "m", attributes: { role: "dialog", label: "Notice", modal: true } }] }],
      ["passive drawer plus covering node", { settled: true, context: { dialog: "\"Your Cart 0\"" }, nodes: [passiveDrawer, { ref: "m", attributes: { role: "region", label: "Sheet", covers: 2 } }] }],
      ["passive drawer plus alertdialog node", { settled: true, context: { dialog: "\"Your Cart 0\"" }, nodes: [passiveDrawer, { ref: "m", attributes: { role: "alertdialog", label: "Confirm" } }] }],
      ["passive drawer plus overlay: true node", { settled: true, context: { dialog: "\"Your Cart 0\"" }, nodes: [passiveDrawer, { ref: "m", attributes: { role: "region", label: "Backdrop", overlay: true } }] }],
      ["context.modal always blocks", { settled: true, context: { modal: "true" }, nodes: [passiveDrawer] }],
      ["context.loading always blocks", { settled: true, context: { loading: "true" }, nodes: [passiveDrawer] }]
    ];
    for (const [label, view] of cases) {
      const { workingMemory, inferenceState } = buildState(env, view);
      expect(isViewBlockedForSortDegrade(workingMemory, inferenceState), label).toBe(true);
    }
  });
});

describe("Wave 23.2: view-exhausted hasPendingCoverageMore completion in goal-check", () => {
  const env = makeNeutralEnv();

  it("completes cleanly when batchLimit is set, coverage.more is true, zero next-batch controls and zero unread lists remain", () => {
    const { workingMemory, inferenceState } = buildState(env, { settled: true, nodes: [] });
    const goal: ExtractDataGoalSpec = {
      id: "peets-coffee-shape",
      kind: "extract_data",
      fields: ["title", "price", "roast", "weight"],
      extraction: { batchLimit: 2 }
    };
    const payloads = [
      {
        rows: [
          { title: "Major Dickason Blend", price: "$20.95" },
          { title: "French Roast", price: "$19.95" }
        ],
        coverage: { more: true }
      }
    ];

    const exhaustedResult = evaluateGoalSatisfaction(
      goal,
      inferenceState,
      workingMemory,
      payloads,
      {
        batchesRead: 1,
        distinctPagesRead: 1,
        hasNextBatchControl: false,
        hasUnreadListOnCurrentView: false
      }
    );
    expect(exhaustedResult.truth).toBe("true");
    expect(exhaustedResult.details).toContain("no next-batch control or unread list remains");
    expect(exhaustedResult.details).toContain("absent optional column(s): roast, weight");

    // Unknown unconstrained secondary column also finishes once no unread list or next control remains.
    const novelOptional = evaluateGoalSatisfaction(
      { ...goal, fields: ["title", "price", "tastingNote"] },
      inferenceState,
      workingMemory,
      payloads,
      {
        batchesRead: 1,
        distinctPagesRead: 1,
        hasNextBatchControl: false,
        hasUnreadListOnCurrentView: false
      }
    );
    expect(novelOptional.truth).toBe("true");
    expect(novelOptional.details).toContain("tastingNote");

    // Strictly required missing field (`price`) does not prematurely refute while coverage.more is true
    // and batchLimit is not yet reached; it refutes cleanly once coverage.more is false or batchLimit is reached.
    const missingStrictMoreOpen = evaluateGoalSatisfaction(
      goal,
      inferenceState,
      workingMemory,
      [{ rows: [{ title: "Major Dickason Blend" }], coverage: { more: true } }],
      {
        batchesRead: 1,
        distinctPagesRead: 1,
        hasNextBatchControl: false,
        hasUnreadListOnCurrentView: false
      }
    );
    expect(missingStrictMoreOpen.truth).toBe("unknown");

    const missingStrictClosed = evaluateGoalSatisfaction(
      goal,
      inferenceState,
      workingMemory,
      [{ rows: [{ title: "Major Dickason Blend" }], coverage: { more: false } }],
      {
        batchesRead: 1,
        distinctPagesRead: 1,
        hasNextBatchControl: false,
        hasUnreadListOnCurrentView: false
      }
    );
    expect(missingStrictClosed.truth).toBe("false");
    expect(missingStrictClosed.details).toContain("price");
  });

  it("still waits when next-batch controls, unread lists, or unset batchLimit remain", () => {
    const { workingMemory, inferenceState } = buildState(env, { settled: true, nodes: [] });
    const goal: ExtractDataGoalSpec = {
      id: "wait-when-open",
      kind: "extract_data",
      fields: ["title", "price", "roast", "weight"],
      extraction: { batchLimit: 2 }
    };
    const payloads = [
      { rows: [{ title: "Blend A", price: "$18.00" }], coverage: { more: true } }
    ];

    const waitCases: readonly [string, ExtractDataGoalSpec, Parameters<typeof evaluateGoalSatisfaction>[4]][] = [
      ["hasNextBatchControl: true", goal, { batchesRead: 1, distinctPagesRead: 1, hasNextBatchControl: true, hasUnreadListOnCurrentView: false }],
      ["hasNextBatchControl: undefined", goal, { batchesRead: 1, distinctPagesRead: 1, hasUnreadListOnCurrentView: false }],
      ["hasUnreadListOnCurrentView: true", goal, { batchesRead: 1, distinctPagesRead: 1, hasNextBatchControl: false, hasUnreadListOnCurrentView: true }],
      ["batchLimit unset with coverage.more: true", { id: "no-batch-limit", kind: "extract_data", fields: ["title", "price", "roast", "weight"] }, { batchesRead: 1, distinctPagesRead: 1, hasNextBatchControl: false, hasUnreadListOnCurrentView: false }]
    ];
    for (const [label, caseGoal, runState] of waitCases) {
      const res = evaluateGoalSatisfaction(caseGoal, inferenceState, workingMemory, payloads, runState);
      expect(res.truth, label).toBe("unknown");
    }
  });

  it("achieves in a single read_list step in runSymbolicFluxNode without looping into read probes", async () => {
    const readRule = mkRule(
      "l2.read-grid",
      [when(atom("active_goal_kind", lit("extract_data"))), when(atom("offers_action", v("list", "nodeId"), lit("read_list")))],
      { action: "read_list", target: v("list", "nodeId") },
      20
    );
    const kb = makeKb(env, [readRule]);
    const view: EnvironmentView = {
      settled: true,
      context: { screen: "coffee_catalog", resultCount: "46" },
      nodes: [
        { ref: "product-grid", attributes: { role: "grid", label: "Coffees" }, actions: ["read_list"] },
        { ref: "item-card", attributes: { role: "link", label: "Major Dickason Blend" }, actions: ["activate"] }
      ]
    };
    const goal: ExtractDataGoalSpec = {
      id: "peets-e2e",
      kind: "extract_data",
      fields: ["title", "price", "roast", "weight"],
      extraction: { batchLimit: 2 }
    };
    const actionsRun: string[] = [];
    const outcome = await runSymbolicFluxNode({
      environment: env,
      kb,
      goal,
      options: { reasoner: "symbolic", recordings: false, offlineEngine: false, teacherOnGap: "off" },
      getView: () => view,
      dispatch: (req) => {
        actionsRun.push(req.action);
        return {
          ok: true,
          view,
          data: {
            rows: [
              { title: "Major Dickason Blend", price: "$20.95" },
              { title: "French Roast", price: "$19.95" }
            ],
            coverage: { more: true }
          }
        };
      }
    });
    expect(outcome.status).toBe("achieved");
    expect(actionsRun).toEqual(["read_list"]);
  });
});

describe("Wave 23.3: session.ts activeGoalKind seeding parity", () => {
  const env = makeNeutralEnv();
  const rules: readonly ConnectionRule[] = [
    mkFact("l2.gk.extract", 0, [when(atom("active_goal_kind", lit("extract_data")))], atom("passive_extract_mode", lit("yes"))),
    mkFact("l2.gk.achieve", 0, [when(atom("active_goal_kind", lit("achieve_facts")))], atom("achieve_mode", lit("yes"))),
    mkRule(
      "l2.read-when-passive",
      [when(atom("passive_extract_mode", lit("yes"))), when(atom("offers_action", v("list", "nodeId"), lit("read_list")))],
      { action: "read_list", target: v("list", "nodeId") },
      15
    )
  ];

  it("seeds activeGoalKind into runStratifiedInference inside runSymbolicBenchmarkLoop", () => {
    const kb = makeKb(env, rules);
    const view: EnvironmentView = {
      settled: true,
      context: { screen: "catalog" },
      nodes: [{ ref: "grid", attributes: { role: "grid", label: "Catalog" }, actions: ["read_list"] }]
    };

    const extractLoop = runSymbolicBenchmarkLoop({
      environment: env,
      kb,
      goal: { id: "g-extract", kind: "extract_data", fields: ["title"] },
      world: {
        currentView: () => view,
        perform: (action) => {
          expect(action).toBe("read_list");
          return { ok: true, view, data: { rows: [{ title: "Item 1" }], coverage: { more: false } } };
        }
      }
    });
    expect(extractLoop.status).toBe("achieved");
    expect(hasActiveGoalKind(extractLoop.steps[0]!.inferenceState.extraFacts, "extract_data")).toBe(true);
    expect(hasDerived(extractLoop.steps[0]!.inferenceState.derivedFacts, "passive_extract_mode", "yes")).toBe(true);
    expect(hasDerived(extractLoop.steps[0]!.inferenceState.derivedFacts, "achieve_mode", "yes")).toBe(false);
    expect(extractLoop.steps[0]!.decision.proofTree.winner?.ruleId).toBe("l2.read-when-passive");

    const achieveLoop = runSymbolicBenchmarkLoop({
      environment: env,
      kb,
      goal: { id: "g-achieve", kind: "achieve_facts", facts: [when(atom("achieve_mode", lit("yes")))] },
      world: {
        currentView: () => view,
        perform: () => ({ ok: true, view })
      }
    });
    expect(achieveLoop.status).toBe("achieved");
    expect(hasActiveGoalKind(achieveLoop.steps[0]!.inferenceState.extraFacts, "achieve_facts")).toBe(true);
    expect(hasActiveGoalKind(achieveLoop.steps[0]!.inferenceState.extraFacts, "extract_data")).toBe(false);
    expect(hasDerived(achieveLoop.steps[0]!.inferenceState.derivedFacts, "achieve_mode", "yes")).toBe(true);
    expect(hasDerived(achieveLoop.steps[0]!.inferenceState.derivedFacts, "passive_extract_mode", "yes")).toBe(false);
  });

  it("seeds activeGoalKind into runStratifiedInference inside runSymbolicSliceLoop", async () => {
    const kb = makeKb(env, rules);
    const view: EnvironmentView = {
      settled: true,
      context: { screen: "catalog" },
      nodes: [{ ref: "grid", attributes: { role: "grid", label: "Catalog" }, actions: ["read_list"] }]
    };
    const provider = createInMemoryKbQueryProvider(kb);

    const sliceLoop = await runSymbolicSliceLoop({
      environment: env,
      goal: { id: "g-slice-extract", kind: "extract_data", fields: ["title"] },
      provider,
      world: {
        currentView: () => view,
        perform: () => ({ ok: true, view, data: { rows: [{ title: "Slice Item 1" }], coverage: { more: false } } })
      }
    });
    await provider.close();
    expect(sliceLoop.status).toBe("achieved");
    expect(hasActiveGoalKind(sliceLoop.steps[0]!.inferenceState.extraFacts, "extract_data")).toBe(true);
    expect(hasDerived(sliceLoop.steps[0]!.inferenceState.derivedFacts, "passive_extract_mode", "yes")).toBe(true);
    expect(sliceLoop.steps[0]!.decision.proofTree.winner?.ruleId).toBe("l2.read-when-passive");
  });
});
