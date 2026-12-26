import { describe, expect, it } from "vitest";
import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
import type {
  ConditionClause,
  ConnectionRule,
  ExtractDataGoalSpec,
  FactAtom,
  FactTerm,
  GoalSpec,
  KnowledgePackDigestInput
} from "@fluxiq/contracts/connections";
import { defineEnvironment, environmentNodeId, z, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { groundAttributeText } from "../../grounding/index.ts";
import {
  buildUnificationContext,
  normalizeContextText,
  runStratifiedInference,
  unifyAtom
} from "../../inference/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { evaluateGoalSatisfaction, findSatisfiableAbsentOptionalColumns } from "../../planner/index.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";
import {
  evaluateSortedResultsSequenceStepDegrade,
  isViewBlockedForSortDegrade
} from "../local-sort-fallback.ts";

const lit = (value: string | number | boolean | null): FactTerm => ({ kind: "literal", value });
const v = (name: string, valueType?: string): FactTerm =>
  valueType !== undefined ? { kind: "variable", name, valueType } : { kind: "variable", name };
const atom = (predicate: string, ...args: FactTerm[]): FactAtom => ({ predicate, args });
const when = (factAtom: FactAtom, expectedTruth: "true" | "false" | "unknown" = "true"): ConditionClause => ({
  atom: factAtom,
  expectedTruth
});

const mkFact = (id: string, clauses: readonly ConditionClause[], assert: FactAtom, stratum = 0): ConnectionRule => ({
  kind: "fact",
  id,
  name: id,
  stratum,
  layer: "l2_environment",
  evidenceGrade: "validated",
  provenance: {
    supportCount: 5,
    distinctContextCount: 2,
    logicalCounterexampleCount: 0,
    environmentFaultCount: 0,
    specificity: clauses.length,
    recencyMs: 1_000,
    linguisticMatchStrength: 1,
    supportIds: ["wave18"],
    logicalCounterexampleIds: [],
    source: "wave18"
  },
  when: [...clauses],
  assert,
  assertTruth: "true",
  enabled: true
});

function createNeutralEnv() {
  return defineEnvironment({
    id: "wave18-neutral-env",
    title: "Wave 18 Neutral Env",
    runtime: "neutral",
    attributes: {
      role: { weight: 3, compare: "exact" },
      kind: { weight: 2, compare: "exact" },
      label: { weight: 4, compare: "text" },
      modal: { state: true },
      blocking: { state: true },
      covered: { state: true },
      covers: { state: true },
      hidden: { state: true },
      closed: { state: true },
      open: { state: true },
      loading: { state: true },
      overlay: { state: true }
    },
    identity: { idFrom: ["role", "label"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
    actions: {
      read_list: { description: "Read records.", params: z.object({ target: environmentNodeId() }), returns: "data" },
      activate: { description: "Activate control.", params: z.object({ target: environmentNodeId() }), returns: "view" }
    },
    guidance: { instructions: "Evaluate goals neutrally." },
    words: { view: "screen", node: "item" }
  });
}

function buildState(
  view: EnvironmentView = { settled: true, nodes: [] },
  rules: readonly ConnectionRule[] = []
) {
  const env = createNeutralEnv();
  const payload: KnowledgePackDigestInput = {
    schemaVersion: "1.0.0",
    id: "test.wave18.pack",
    version: "0.1.0",
    name: "Wave 18 Test Pack",
    layer: "l2_environment",
    dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id],
    facts: [],
    lexicon: [],
    rules: [...rules]
  };
  const kb = compileKnowledgeBase(
    [FLUXIQ_GLOBAL_MODEL_V0, { ...payload, digest: computeKnowledgePackDigest(payload) }],
    env
  );
  const workingMemory = ingestEnvironmentView({
    environment: env,
    view,
    lexicon: kb.lexicon,
    groundText: (input) => groundAttributeText({ ...input, lexicon: kb.lexicon }),
    viewSequence: 0,
    observedAtMs: 1_000
  });
  const inferenceState = runStratifiedInference({ kb, workingMemory });
  return { env, kb, workingMemory, inferenceState };
}

function mkCatalogRows(count: number, sparseEvery?: number, sparseKey?: string, sparseValue?: string) {
  return Array.from({ length: count }, (_, idx) => ({
    title: `Item ${String(idx + 1)}`,
    price: `$${String(20 + idx)}.00`,
    ...(sparseEvery !== undefined && sparseKey !== undefined && idx % sparseEvery === 0
      ? { [sparseKey]: `${sparseValue ?? "Spec"} ${String(idx + 1)}` }
      : {})
  }));
}

describe("Wave 18.1: emptyFilterExhausted and sparse unconstrained secondary columns", () => {
  it("achieves exhausted 0-match filtered runs with absent/sparse secondary columns and emits warning", () => {
    const { workingMemory, inferenceState } = buildState();
    const rows = mkCatalogRows(53, 5, "steel", "Carbon");
    const payloads = [
      { rows: rows.slice(0, 27), coverage: { more: true } },
      { rows: rows.slice(27), coverage: { more: true } }
    ];
    const exhausted2 = {
      batchesRead: 2,
      distinctPagesRead: 2,
      hasNextBatchControl: false,
      hasUnreadListOnCurrentView: false
    };

    const goal: ExtractDataGoalSpec = {
      id: "empty-filter-53-rows",
      kind: "extract_data",
      fields: ["title", "price", "maker", "steel", "designer", "availability"],
      filter: {
        kind: "and",
        exprs: [
          { kind: "predicate", field: "price", operator: "gte", value: lit(200) },
          { kind: "predicate", field: "price", operator: "lte", value: lit(500) }
        ]
      },
      extraction: { batchLimit: 2, sort: { field: "price", direction: "asc", applyInEnvironment: true } }
    };

    const res = evaluateGoalSatisfaction(goal, inferenceState, workingMemory, payloads, exhausted2);
    expect(res.truth).toBe("true");
    expect(res.details).toContain("Extracted 0 row(s) (0 matched, 53 unique)");
    expect(res.details).toContain("absent optional column(s): maker, designer, availability");
    expect(res.details).toContain("sparse optional column(s): steel");
    expect(res.qualityDefects).toEqual([
      expect.objectContaining({
        kind: "empty_filtered_result",
        severity: "warning",
        ratio: 0
      })
    ]);

    // Also achieves via explicitCoverageMore: false without batchLimit.
    const noBatchLimitGoal: ExtractDataGoalSpec = {
      id: "empty-filter-explicit-done",
      kind: "extract_data",
      fields: ["title", "price", "tastingNotes", "origin"],
      filter: { kind: "predicate", field: "price", operator: "gte", value: lit(500) }
    };
    const explicitDoneRes = evaluateGoalSatisfaction(
      noBatchLimitGoal,
      inferenceState,
      workingMemory,
      [{ rows: mkCatalogRows(20, 4, "origin", "Highland"), coverage: { more: false } }],
      { batchesRead: 1, distinctPagesRead: 1 }
    );
    expect(explicitDoneRes.truth).toBe("true");
    expect(explicitDoneRes.qualityDefects?.some((d) => d.kind === "empty_filtered_result" && d.severity === "warning")).toBe(true);

    // Local sort fallback + satisfied fields + emptyFilterExhausted completes instead of falling through to false.
    const localSortEmpty = evaluateGoalSatisfaction(
      {
        id: "empty-filter-local-sort",
        kind: "extract_data",
        fields: ["title", "price"],
        filter: { kind: "predicate", field: "price", operator: "gte", value: lit(999) },
        extraction: { batchLimit: 2, sort: { field: "price", direction: "asc", applyInEnvironment: true } }
      },
      inferenceState,
      workingMemory,
      payloads,
      { ...exhausted2, hasSortTransitionCandidate: false, allowLocalSortFallback: true }
    );
    expect(localSortEmpty.truth).toBe("true");
    expect(localSortEmpty.details).toContain("applied local sort fallback");

    // Stays unknown while pagination remains open (not exhausted yet).
    const stillOpen = evaluateGoalSatisfaction(
      goal,
      inferenceState,
      workingMemory,
      payloads.slice(0, 1),
      { batchesRead: 1, distinctPagesRead: 1, hasNextBatchControl: true, hasUnreadListOnCurrentView: false }
    );
    expect(stillOpen.truth).toBe("unknown");
  });

  it("keeps empty-filter refutation strict when raw rows lack data, identity, filter/sort fields, or minFieldCoverage", () => {
    const { workingMemory, inferenceState } = buildState();
    const exhausted2 = {
      batchesRead: 2,
      distinctPagesRead: 2,
      hasNextBatchControl: false,
      hasUnreadListOnCurrentView: false
    };

    // 1. 0 raw records.
    expect(
      evaluateGoalSatisfaction(
        {
          id: "zero-raw",
          kind: "extract_data",
          fields: ["title", "price", "maker"],
          filter: { kind: "predicate", field: "price", operator: "gte", value: lit(200) },
          extraction: { batchLimit: 2 }
        },
        inferenceState,
        workingMemory,
        [{ rows: [], coverage: { more: false } }],
        exhausted2
      ).truth
    ).toBe("false");

    // 2. Missing primary identity field on raw rows.
    expect(
      evaluateGoalSatisfaction(
        {
          id: "no-title-raw",
          kind: "extract_data",
          fields: ["title", "price", "maker"],
          filter: { kind: "predicate", field: "price", operator: "gte", value: lit(200) },
          extraction: { batchLimit: 2 }
        },
        inferenceState,
        workingMemory,
        [{ rows: [{ price: "$10.00" }], coverage: { more: false } }],
        exhausted2
      ).truth
    ).toBe("false");

    // 3. Filter field in goal.fields marked optional yet absent across raw rows.
    expect(
      evaluateGoalSatisfaction(
        {
          id: "optional-filter-missing",
          kind: "extract_data",
          fields: ["title", "price", "steel"],
          filter: { kind: "predicate", field: "steel", operator: "eq", value: lit("Aogami") },
          extraction: { batchLimit: 2, optionalFields: ["steel"] }
        },
        inferenceState,
        workingMemory,
        [{ rows: [{ title: "Item 1", price: "$50.00" }], coverage: { more: false } }],
        exhausted2
      ).truth
    ).toBe("false");

    // 4. Filter field NOT in goal.fields absent across raw rows vs populated across raw rows.
    const externalFilterGoal: ExtractDataGoalSpec = {
      id: "external-filter",
      kind: "extract_data",
      fields: ["title", "maker"],
      filter: { kind: "predicate", field: "price", operator: "gte", value: lit(500) },
      extraction: { batchLimit: 2 }
    };
    expect(
      evaluateGoalSatisfaction(
        externalFilterGoal,
        inferenceState,
        workingMemory,
        [{ rows: [{ title: "Item 1" }], coverage: { more: false } }],
        exhausted2
      ).truth
    ).toBe("false");
    expect(
      evaluateGoalSatisfaction(
        externalFilterGoal,
        inferenceState,
        workingMemory,
        [{ rows: [{ title: "Item 1", price: "$25.00" }], coverage: { more: false } }],
        exhausted2
      ).truth
    ).toBe("true");

    // 5. Missing sort field on raw rows.
    expect(
      evaluateGoalSatisfaction(
        {
          id: "missing-sort-raw",
          kind: "extract_data",
          fields: ["title", "price", "maker"],
          filter: { kind: "predicate", field: "price", operator: "gte", value: lit(200) },
          extraction: { batchLimit: 2, sort: { field: "rank", direction: "asc" } }
        },
        inferenceState,
        workingMemory,
        [{ rows: [{ title: "Item 1", price: "$25.00" }], coverage: { more: false } }],
        exhausted2
      ).truth
    ).toBe("false");

    // 6. Explicit minFieldCoverage stays strict.
    expect(
      evaluateGoalSatisfaction(
        {
          id: "strict-min-cov-empty",
          kind: "extract_data",
          fields: ["title", "price", "maker"],
          filter: { kind: "predicate", field: "price", operator: "gte", value: lit(200) },
          extraction: { batchLimit: 2, minFieldCoverage: 0.8 }
        },
        inferenceState,
        workingMemory,
        [{ rows: [{ title: "Item 1", price: "$25.00" }], coverage: { more: false } }],
        exhausted2
      ).truth
    ).toBe("false");

    // 7. Direct call without allowEmptyFilterCoverage still rejects filteredRows.length === 0.
    expect(
      findSatisfiableAbsentOptionalColumns(
        {
          id: "direct-no-opt",
          kind: "extract_data",
          fields: ["title", "price", "maker"],
          filter: { kind: "predicate", field: "price", operator: "gte", value: lit(200) }
        },
        {
          missingRequiredFields: ["maker"],
          filteredRows: [],
          dedupedRecordCount: 10,
          fieldCoverage: [
            { field: "title", optional: false, presentCount: 10 },
            { field: "price", optional: false, presentCount: 10 },
            { field: "maker", optional: false, presentCount: 0 }
          ]
        },
        inferenceState
      )
    ).toBeUndefined();
  });

  it("allows sparse unconstrained secondary columns after exhaustion while keeping strict fields and page-1 unread lists intact", () => {
    const { workingMemory, inferenceState } = buildState();
    const exhausted2 = {
      batchesRead: 2,
      distinctPagesRead: 2,
      hasNextBatchControl: false,
      hasUnreadListOnCurrentView: false
    };

    const sparseRows = mkCatalogRows(53, 6, "tastingNotes", "Citrus").map((row, idx) =>
      idx % 10 === 0 ? { ...row, designer: `Studio ${String(idx)}` } : row
    );
    const goal: ExtractDataGoalSpec = {
      id: "sparse-unconstrained-ok",
      kind: "extract_data",
      fields: ["title", "price", "tastingNotes", "designer", "availability"],
      extraction: { batchLimit: 2 }
    };
    const res = evaluateGoalSatisfaction(
      goal,
      inferenceState,
      workingMemory,
      [{ rows: sparseRows, coverage: { more: false } }],
      exhausted2
    );
    expect(res.truth).toBe("true");
    expect(res.details).toContain("absent optional column(s): availability");
    expect(res.details).toContain("sparse optional column(s): tastingNotes, designer");

    // Page 1 with unread same-view list keeps sparse unconstrained columns open (allowUnconstrainedSecondary: false).
    expect(
      evaluateGoalSatisfaction(
        { id: "p1-unread-sparse", kind: "extract_data", fields: ["title", "price", "designer"], extraction: { batchLimit: 1 } },
        inferenceState,
        workingMemory,
        [{ rows: [{ title: "Item 1", price: "$10", designer: "A" }, { title: "Item 2", price: "$20" }, { title: "Item 3", price: "$30" }], coverage: { more: true } }],
        { batchesRead: 1, distinctPagesRead: 1, sameViewListsRead: 1, hasUnreadListOnCurrentView: true }
      ).truth
    ).toBe("unknown");

    // Strict fields stay required even when sparsely populated.
    const sparseStrictRows = [
      { title: "Item 1", price: "$10", steel: "White #2" },
      { title: "Item 2" },
      { title: "Item 3" },
      { title: "Item 4" }
    ];
    expect(
      evaluateGoalSatisfaction(
        { id: "sparse-price", kind: "extract_data", fields: ["title", "price"], extraction: { batchLimit: 2 } },
        inferenceState,
        workingMemory,
        [{ rows: sparseStrictRows, coverage: { more: false } }],
        exhausted2
      ).truth
    ).toBe("false");
    expect(
      evaluateGoalSatisfaction(
        {
          id: "sparse-filter-steel",
          kind: "extract_data",
          fields: ["title", "steel"],
          filter: { kind: "predicate", field: "steel", operator: "eq", value: lit("Aogami") },
          extraction: { batchLimit: 2 }
        },
        inferenceState,
        workingMemory,
        [{ rows: sparseStrictRows, coverage: { more: false } }],
        exhausted2
      ).truth
    ).toBe("false");
  });
});

describe("Wave 18.2: non-modal non-covering overlay tolerance in isViewBlockedForSortDegrade", () => {
  const overlayRule = mkFact(
    "l2.view-overlay-active",
    [when(atom("node_attr", v("n", "nodeId"), lit("role"), lit("dialog")))],
    atom("view_overlay_active", lit("dialog"))
  );

  it("allows sort degradation when only a passive non-modal non-covering dialog/drawer is present", () => {
    const passiveView: EnvironmentView = {
      settled: true,
      context: { screen: "results" },
      nodes: [
        { ref: "drawer", attributes: { role: "dialog", label: "Basket drawer", covers: 0 } },
        { ref: "item-1", attributes: { role: "listitem", label: "Entry 1" } }
      ]
    };
    const { env, kb, workingMemory, inferenceState } = buildState(passiveView, [overlayRule]);
    expect(inferenceState.derivedFactsByPredicate.get("view_overlay_active")?.some((f) => f.truth === "true")).toBe(true);
    expect(isViewBlockedForSortDegrade(workingMemory, inferenceState)).toBe(false);

    const goal: GoalSpec = {
      id: "seq-passive-drawer",
      kind: "sequence",
      steps: [
        { id: "s-sort", kind: "achieve_facts", facts: [when(atom("view_state", lit("sorted_results")))] },
        { id: "s-extract", kind: "extract_data", fields: ["title", "price"], extraction: { sort: { field: "price", direction: "asc", applyInEnvironment: true } } }
      ]
    };
    const degrade = evaluateSortedResultsSequenceStepDegrade({
      input: { environment: env, kb, goal, getView: () => passiveView, dispatch: () => ({ ok: true }) },
      decision: {
        status: "knowledge_gap",
        goalEvaluation: { truth: "unknown", details: "waiting", activeSubgoal: goal.steps[0]! },
        latchedStepIndices: new Set(),
        proofTree: { id: "p", snapshotId: workingMemory.snapshotId, modelDigest: kb.modelDigest, stepIndex: 0, decidedAtMs: 1_000, goalId: "s-sort", derivation: [], runnerUps: [] }
      },
      workingMemory,
      inferenceState,
      history: [],
      trackingState: {},
      suppressed: new Set(),
      triedProbeKeys: new Set(),
      triedSortDisclosureNodeIds: new Set(),
      consecutiveNoProgressProbes: 0
    });
    expect(degrade.status).toBe("degrade");

    // Non-modal view_state("dialog") alone without blocking overlay also stays unblocked.
    const viewStateRule = mkFact(
      "l2.view-state-dialog",
      [when(atom("node_attr", v("n", "nodeId"), lit("role"), lit("dialog")))],
      atom("view_state", lit("dialog"))
    );
    const vsState = buildState(passiveView, [viewStateRule]);
    expect(isViewBlockedForSortDegrade(vsState.workingMemory, vsState.inferenceState)).toBe(false);
  });

  it("keeps blocking on modal, covering, covered, view_blocked, auth, and loading views", () => {
    const blockingCases: readonly [string, EnvironmentView, readonly ConnectionRule[]][] = [
      ["modal dialog", { settled: true, nodes: [{ ref: "dlg", attributes: { role: "dialog", label: "Notice", modal: true } }] }, [overlayRule]],
      ["covers > 0", { settled: true, nodes: [{ ref: "dlg", attributes: { role: "dialog", label: "Notice", covers: 4 } }] }, [overlayRule]],
      ["covered node", { settled: true, nodes: [{ ref: "dlg", attributes: { role: "dialog", label: "Notice" } }, { ref: "row", attributes: { role: "listitem", label: "Row 1", covered: true } }] }, [overlayRule]],
      ["blocking flag", { settled: true, nodes: [{ ref: "dlg", attributes: { role: "dialog", label: "Notice", blocking: true } }] }, [overlayRule]],
      ["alertdialog role", { settled: true, nodes: [{ ref: "dlg", attributes: { role: "alertdialog", label: "Confirm" } }] }, []],
      ["overlay attr true", { settled: true, nodes: [{ ref: "dlg", attributes: { role: "region", label: "Sheet", overlay: true } }] }, []],
      ["view_blocked fact", { settled: true, nodes: [{ ref: "dlg", attributes: { role: "dialog", label: "Gate" } }] }, [overlayRule, mkFact("l2.vb", [when(atom("view_overlay_active", lit("dialog")))], atom("view_blocked", lit("consent")), 4)]],
      ["modal overlay fact", { settled: true, nodes: [{ ref: "x", attributes: { role: "region", label: "Gate" } }] }, [mkFact("l2.vm", [when(atom("node_attr", v("n", "nodeId"), lit("role"), lit("region")))], atom("view_overlay_active", lit("modal")))]],
      ["auth gate", { settled: true, nodes: [{ ref: "g", attributes: { role: "banner", label: "Sign in to continue" } }] }, []],
      ["unsettled view", { settled: false, nodes: [] }, []],
      ["loading context", { settled: true, context: { loading: "true" }, nodes: [] }, []],
      ["loading node", { settled: true, nodes: [{ ref: "s", attributes: { role: "status", label: "Wait", loading: true } }] }, []]
    ];
    for (const [label, view, rules] of blockingCases) {
      const { workingMemory, inferenceState } = buildState(view, rules);
      expect(isViewBlockedForSortDegrade(workingMemory, inferenceState), label).toBe(true);
    }

    // Closed or hidden modal dialog does not block.
    const closedModal = buildState(
      { settled: true, nodes: [{ ref: "dlg", attributes: { role: "dialog", label: "Notice", modal: true, closed: true } }] },
      []
    );
    expect(isViewBlockedForSortDegrade(closedModal.workingMemory, closedModal.inferenceState)).toBe(false);

    // Wave 20: Background-timer settled: false stays blocked without allowUnsettledWithCollection,
    // but allows sort degradation when an extractable collection is rendered and no loading cue exists.
    const unsettledWithList = buildState(
      { settled: false, nodes: [{ ref: "grid", attributes: { role: "grid", label: "Products" }, actions: ["read_list"] }] },
      []
    );
    expect(isViewBlockedForSortDegrade(unsettledWithList.workingMemory, unsettledWithList.inferenceState)).toBe(true);
    expect(
      isViewBlockedForSortDegrade(unsettledWithList.workingMemory, unsettledWithList.inferenceState, {
        allowUnsettledWithCollection: true
      })
    ).toBe(false);

    // Explicit loading context still blocks even when allowUnsettledWithCollection is true.
    const unsettledLoading = buildState(
      { settled: false, context: { loading: "true" }, nodes: [{ ref: "grid", attributes: { role: "grid", label: "Products" }, actions: ["read_list"] }] },
      []
    );
    expect(
      isViewBlockedForSortDegrade(unsettledLoading.workingMemory, unsettledLoading.inferenceState, {
        allowUnsettledWithCollection: true
      })
    ).toBe(true);
  });
});

describe("Wave 18.3: percent-decoded URL and query matching in context_matches", () => {
  it("matches percent-encoded parameters, query '+' spaces, UTF-8 escapes, and malformed '%' safely", () => {
    expect(normalizeContextText("Section_One/two-three+four%20five")).toBe(
      "section one two three four five"
    );

    const { workingMemory, inferenceState } = buildState({
      settled: true,
      context: {
        url: "https://example.org/search?q=whole+bean+coffee&sort=Price%3A%20Low-High&tag=caf%C3%A9",
        alt: "https://example.org/list?bad=100%&err=%E0%A4%A&sort=Price%3A%20Low-High&mode=price%2Dlow",
        path: "app://catalog/show_items"
      },
      nodes: []
    });
    const ctx = buildUnificationContext(inferenceState, workingMemory);

    const isMatch = (key: string, needle: string): boolean => {
      const hits = unifyAtom(atom("context_matches", lit(key), lit(needle)), ctx);
      return hits.length === 1 && hits[0]?.truth === "true";
    };

    expect(isMatch("url", "Price: Low-High")).toBe(true);
    expect(isMatch("url", "Price: Low High")).toBe(true);
    expect(isMatch("url", "Price%3A%20Low-High")).toBe(true);
    expect(isMatch("url", "Low-High")).toBe(true);
    expect(isMatch("url", "whole bean coffee")).toBe(true);
    expect(isMatch("url", "whole%20bean%20coffee")).toBe(true);
    expect(isMatch("url", "café")).toBe(true);
    expect(isMatch("url", "price")).toBe(true);
    expect(isMatch("alt", "Price: Low-High")).toBe(true);
    expect(isMatch("alt", "price low")).toBe(true);

    // Word boundaries remain strict.
    expect(isMatch("path", "show")).toBe(true);
    expect(isMatch("path", "item")).toBe(false);
    expect(isMatch("url", "lows")).toBe(false);
    expect(isMatch("url", "beaned")).toBe(false);
  });
});
