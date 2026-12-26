import { describe, expect, it } from "vitest";
import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
import type {
  ConditionClause, ConnectionRule, ExtractDataGoalSpec, FactAtom, FactTerm,
  ForEachGoalSpec, KnowledgePackDigestInput, TransitionRule
} from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import { defineEnvironment, environmentNodeId, z, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { CORE_LEXICON_ENTRIES, FLUXIQ_GLOBAL_MODEL_V0, FLUXIQ_GLOBAL_MODEL_V1 } from "../../global-model/index.ts";
import { groundAttributeText } from "../../grounding/index.ts";
import { runStratifiedInference } from "../../inference/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { decideNextSymbolicStep, evaluateGoalSatisfaction, shapeSymbolicRunOutputs } from "../../planner/index.ts";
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
  supportIds: ["wave15"], logicalCounterexampleIds: [], source: "wave15"
});
const mkRule = (
  id: string, clauses: readonly ConditionClause[], action: TransitionRule["do"],
  opts: { expect?: TransitionRule["expect"]; supportCount?: number } = {}
): TransitionRule => ({
  kind: "transition", id, name: id, layer: "l2_environment", evidenceGrade: "validated",
  provenance: prov(clauses.length, opts.supportCount), when: [...clauses], do: action,
  expect: opts.expect ?? [], safety: "read_only", enabled: true
});
const mkFact = (id: string, clauses: readonly ConditionClause[], assert: FactAtom): ConnectionRule => ({
  kind: "fact", id, name: id, stratum: 0, layer: "l2_environment", evidenceGrade: "validated",
  provenance: prov(clauses.length, 3), when: [...clauses], assert, assertTruth: "true", enabled: true
});
const hasDerived = (
  facts: readonly { readonly predicate: string; readonly args: readonly FactTerm[]; readonly truth: string }[],
  predicate: string, value: string
) => facts.some((f) => f.predicate === predicate && f.truth === "true" && f.args[0]?.kind === "literal" && f.args[0].value === value);

function makeAuthEnv() {
  return defineEnvironment({
    id: "wave15-auth-env", title: "Wave 15 Auth Env", runtime: "neutral",
    attributes: {
      role: { weight: 3, compare: "exact" }, label: { weight: 4, compare: "text" },
      status: { state: true }, stageKey: { state: true }, disabled: { state: true }
    },
    identity: { idFrom: ["role", "label"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
    actions: { activate: { description: "Activate control.", params: z.object({ target: environmentNodeId() }), returns: "view" } },
    guidance: { instructions: "Inspect auth view state neutrally." }, words: { view: "screen", node: "item" }
  });
}

function makeCatalogEnv() {
  return defineEnvironment({
    id: "wave15-catalog-env", title: "Wave 15 Catalog Env", runtime: "neutral",
    attributes: {
      role: { weight: 3, compare: "exact" }, label: { weight: 4, compare: "text" }, status: { state: true },
      title: { weight: 2, compare: "text" }, price: { weight: 2 }, warranty: { weight: 1 }, disabled: { state: true }
    },
    identity: { idFrom: ["role", "label"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
    actions: {
      read_list: { description: "Read rows.", params: z.object({ target: environmentNodeId() }), returns: "data" },
      activate: { description: "Activate node.", params: z.object({ target: environmentNodeId() }), returns: "view" },
      back: { description: "Return.", params: z.object({}), returns: "view" },
      next_page: { description: "Next batch.", params: z.object({ target: environmentNodeId() }), returns: "view" },
      sort: { description: "Sort results.", params: z.object({ target: environmentNodeId() }), returns: "view" },
      toggle_section: { description: "Toggle section.", params: z.object({ target: environmentNodeId() }), returns: "view", explorable: true }
    },
    guidance: { instructions: "Sort and extract catalog items safely." }, words: { view: "screen", node: "item" }
  });
}

function makeKb(env: ReturnType<typeof makeCatalogEnv>, rules: readonly ConnectionRule[]) {
  const payload: KnowledgePackDigestInput = {
    schemaVersion: "1.0.0", id: "test.wave15.catalog", version: "0.1.0", name: "Wave 15 Pack",
    layer: "l2_environment", dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id], facts: [], lexicon: [], rules: [...rules]
  };
  return compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, { ...payload, digest: computeKnowledgePackDigest(payload) }], env);
}

const READ_RULE = mkRule("l2.read-grid", [when(atom("active_goal_kind", lit("extract_data"))), when(atom("offers_action", v("list", "nodeId"), lit("read_list")))], { action: "read_list", target: v("list", "nodeId") }, { supportCount: 20 });
const OPEN_RULE = mkRule("l2.open-item", [when(atom("active_goal_kind", lit("for_each"))), when(atom("input_binding", lit("targetQuery"), v("q", "string"))), when(atom("matches_query", v("item", "nodeId"), v("q", "string"))), when(atom("offers_action", v("item", "nodeId"), lit("activate")))], { action: "activate", target: v("item", "nodeId") });
const DETAIL_READ_RULE = mkRule("l2.read-detail", [when(atom("active_goal_kind", lit("extract_data"))), when(atom("view_context", lit("screen"), lit("mixer_detail"))), when(atom("offers_action", v("spec", "nodeId"), lit("read_list")))], { action: "read_list", target: v("spec", "nodeId") });
const RETURN_RULE = mkRule("l2.return-list", [when(atom("input_binding", lit("returnToList"), lit(true))), when(atom("view_context", lit("screen"), lit("mixer_detail"))), when(atom("offers_action", v("ctrl", "nodeId"), lit("back")))], { action: "back", target: v("ctrl", "nodeId") });
const SORT_FACT_RULE = mkFact("l2.fact.sorted-results", [when(atom("node_attr", v("n", "nodeId"), lit("status"), lit("sorted_results")))], atom("view_state", lit("sorted_results")));
const SORT_RULE = mkRule("l2.sort-price", [when(atom("view_state", lit("sorted_results")), "unknown"), when(atom("offers_action", v("ctrl", "nodeId"), lit("sort")))], { action: "sort", target: v("ctrl", "nodeId") }, { expect: [{ kind: "fact", atom: atom("view_state", lit("sorted_results")) }], supportCount: 2 });
const NEXT_RULE = mkRule("l2.next", [when(atom("active_goal_kind", lit("extract_data"))), when(atom("offers_action", v("btn", "nodeId"), lit("next_page")))], { action: "next_page", target: v("btn", "nodeId") });
const RUN_OPTS = { reasoner: "symbolic" as const, recordings: false, offlineEngine: false, teacherOnGap: "off" as const };

describe("Wave 15: L1 auth_gate precision and local sort fallback for applyInEnvironment", () => {
  it("keeps V0 and V1 auth_gate lexicon aligned with a valid SHA-256 digest", () => {
    expect(FLUXIQ_GLOBAL_MODEL_V1.digest).toBe(computeKnowledgePackDigest(FLUXIQ_GLOBAL_MODEL_V1));
    const v0Auth = CORE_LEXICON_ENTRIES.find((entry) => entry.id === "l1.lex.auth_gate");
    const v1Auth = FLUXIQ_GLOBAL_MODEL_V1.lexicon.find((entry) => entry.id === "l1.lex.auth_gate");
    expect(v0Auth).toBeDefined();
    expect(v1Auth).toEqual(v0Auth);
  });

  it("does not assert auth_gate or view_blocked on public views with bare account/login controls", () => {
    const env = makeAuthEnv();
    const publicLabels = ["Log in", "Sign in", "Login", "Signin", "Authenticate", "Account login", "My Account", "Sign in / Register"];
    for (const model of [FLUXIQ_GLOBAL_MODEL_V0, FLUXIQ_GLOBAL_MODEL_V1]) {
      const kb = compileKnowledgeBase([model], env);
      const view: EnvironmentView = {
        settled: true,
        context: { screen: "public_catalog_home" },
        nodes: [
          { ref: "hdr", attributes: { role: "heading", label: "Specialty Coffee Roasters" } },
          ...publicLabels.map((label, idx) => ({ ref: `nav-${String(idx)}`, attributes: { role: "control", label }, actions: ["activate"] as const }))
        ]
      };
      const wm = ingestEnvironmentView({ environment: env, view, lexicon: kb.lexicon, groundText: (i) => groundAttributeText({ ...i, lexicon: kb.lexicon }), viewSequence: 0, observedAtMs: 0 });
      const inferred = runStratifiedInference({ kb, workingMemory: wm });
      expect(hasDerived(inferred.derivedFacts, "view_state", "auth_gate")).toBe(false);
      expect(hasDerived(inferred.derivedFacts, "view_blocked", "auth_gate")).toBe(false);
      expect(hasDerived(inferred.derivedFacts, "workflow_status", "blocked")).toBe(false);
    }
  });

  it("still asserts auth_gate, view_blocked, and blocked workflow_status on genuine gate cues", () => {
    const env = makeAuthEnv();
    const gateCases: readonly [string, Record<string, string>][] = [
      ["login required", { role: "banner", label: "Login required" }],
      ["sign in to continue", { role: "banner", label: "Sign in to continue" }],
      ["log in to continue", { role: "banner", label: "Log in to continue" }],
      ["authentication required", { role: "banner", label: "Authentication required" }],
      ["enter verification code", { role: "banner", label: "Enter verification code" }],
      ["two-factor authentication", { role: "banner", label: "Two-factor authentication" }],
      ["session expired", { role: "banner", label: "Session expired" }],
      ["verify identity prompt", { role: "banner", label: "Verify Identity to Continue" }],
      ["credential_field role", { role: "credential_field", label: "Operator Passcode" }],
      ["stageKey auth_gate", { role: "field", label: "Token", stageKey: "auth_gate" }],
      ["status auth_required", { role: "banner", label: "Protected Area", status: "auth_required" }]
    ];
    for (const model of [FLUXIQ_GLOBAL_MODEL_V0, FLUXIQ_GLOBAL_MODEL_V1]) {
      const kb = compileKnowledgeBase([model], env);
      for (const [name, attrs] of gateCases) {
        const view: EnvironmentView = { settled: true, context: { screen: "restricted_gate" }, nodes: [{ ref: "gate-node", attributes: attrs }] };
        const wm = ingestEnvironmentView({ environment: env, view, lexicon: kb.lexicon, groundText: (i) => groundAttributeText({ ...i, lexicon: kb.lexicon }), viewSequence: 0, observedAtMs: 0 });
        const inferred = runStratifiedInference({ kb, workingMemory: wm });
        expect(hasDerived(inferred.derivedFacts, "view_state", "auth_gate"), `${model.id}: ${name}`).toBe(true);
        expect(hasDerived(inferred.derivedFacts, "view_blocked", "auth_gate"), `${model.id}: ${name}`).toBe(true);
        expect(hasDerived(inferred.derivedFacts, "workflow_status", "blocked"), `${model.id}: ${name}`).toBe(true);
      }
    }
  });

  it("achieves standalone extract_data with local sort fallback when no sort control exists and pagination is exhausted", async () => {
    const env = makeCatalogEnv();
    const kb = makeKb(env, [READ_RULE]);
    const view: EnvironmentView = {
      settled: true, context: { screen: "mixer_results" },
      nodes: [
        { ref: "grid", attributes: { role: "grid", label: "Stand Mixers" }, actions: ["read_list"] },
        { ref: "faq", attributes: { role: "disclosure", label: "Shipping Details" }, actions: ["toggle_section"] }
      ]
    };
    const actionsRun: string[] = [];
    const goal: ExtractDataGoalSpec = {
      id: "extract-mixers-sorted", kind: "extract_data", fields: ["title", "price"],
      extraction: { sort: { field: "price", direction: "asc", applyInEnvironment: true } }
    };
    const outcome = await runSymbolicFluxNode({
      environment: env, kb, goal, options: RUN_OPTS, getView: () => view,
      dispatch: (req) => {
        actionsRun.push(req.action);
        return {
          ok: true, view,
          data: { rows: [{ title: "Pro Mixer 700", price: "$499.00" }, { title: "Mini Mixer 200", price: "$199.00" }, { title: "Classic Mixer 450", price: "$299.00" }], coverage: { more: true } }
        };
      }
    });
    expect(outcome.status).toBe("achieved");
    expect(actionsRun).toEqual(["read_list"]);
    const shaped = shapeSymbolicRunOutputs(outcome.dataReturned, { goal, kb }) as { rows: { title: string }[] };
    expect(shaped.rows.map((r) => r.title)).toEqual(["Mini Mixer 200", "Classic Mixer 450", "Pro Mixer 700"]);
  });

  it("advances KitchenAid-shaped for_each drill-down in locally sorted order without stalling in dead safe probes", async () => {
    const env = makeCatalogEnv();
    const kb = makeKb(env, [READ_RULE, OPEN_RULE, DETAIL_READ_RULE, RETURN_RULE]);
    const rows = [
      { title: "Pro Mixer 700", price: "$499.00" },
      { title: "Mini Mixer 200", price: "$199.00" },
      { title: "Classic Mixer 450", price: "$299.00" }
    ];
    const warrantyByTitle: Record<string, string> = { "Pro Mixer 700": "5 years", "Mini Mixer 200": "1 year", "Classic Mixer 450": "2 years" };
    let screen: "list" | "detail" = "list";
    let activeTitle = "";
    const listView: EnvironmentView = {
      settled: true, context: { screen: "mixer_results" },
      nodes: [
        { ref: "grid", attributes: { role: "grid", label: "Stand Mixers" }, actions: ["read_list"] },
        { ref: "faq", attributes: { role: "disclosure", label: "Care Guide" }, actions: ["toggle_section"] },
        ...rows.map((row, idx) => ({ ref: `item-${String(idx)}`, attributes: { role: "item", label: row.title, price: row.price }, actions: ["activate"] as const }))
      ]
    };
    const detailView = (title: string): EnvironmentView => ({
      settled: true, context: { screen: "mixer_detail" },
      nodes: [
        { ref: "detail-heading", attributes: { role: "heading", label: title } },
        { ref: "detail-specs", attributes: { role: "list", label: "Specs" }, actions: ["read_list"] },
        { ref: "back-btn", attributes: { role: "control", label: "Back" }, actions: ["back"] }
      ]
    });
    const openedTitles: string[] = [];
    const actionsRun: string[] = [];
    const goal: ForEachGoalSpec = {
      id: "drill-cheapest-mixers", kind: "for_each", limit: 2, returnToSource: true,
      source: { id: "mixer-source", kind: "extract_data", fields: ["title", "price"], extraction: { rowLimit: 2, sort: { field: "price", direction: "asc", applyInEnvironment: true } } },
      itemGoal: { id: "mixer-detail", kind: "extract_data", fields: ["warranty"] }
    };
    const outcome = await runSymbolicFluxNode({
      environment: env, kb, goal, options: RUN_OPTS,
      getView: () => (screen === "list" ? listView : detailView(activeTitle)),
      dispatch: (req) => {
        actionsRun.push(req.action);
        if (req.action === "read_list") {
          return screen === "list"
            ? { ok: true, data: { rows, coverage: { more: true } }, view: listView }
            : { ok: true, data: { rows: [{ warranty: warrantyByTitle[activeTitle] ?? "none" }], coverage: { more: false } }, view: detailView(activeTitle) };
        }
        if (req.action === "activate") {
          activeTitle = rows.find((_, idx) => req.targetRef === `item-${String(idx)}`)?.title ?? "";
          openedTitles.push(activeTitle);
          screen = "detail";
          return { ok: true, view: detailView(activeTitle) };
        }
        screen = "list";
        return { ok: true, view: listView };
      }
    });
    expect(outcome.status).toBe("achieved");
    expect(actionsRun).not.toContain("toggle_section");
    expect(openedTitles).toEqual(["Mini Mixer 200", "Classic Mixer 450"]);
    const merged = shapeSymbolicRunOutputs(outcome.dataReturned, { goal, kb }) as { rows: { title: string; price: string; warranty: string }[] };
    expect(merged.rows).toEqual([
      { title: "Mini Mixer 200", price: "$199.00", warranty: "1 year" },
      { title: "Classic Mixer 450", price: "$299.00", warranty: "2 years" }
    ]);
  });

  it("completes unbounded for_each when coverage.more is true but no next-batch or sort control exists", async () => {
    const env = makeCatalogEnv();
    const kb = makeKb(env, [READ_RULE, OPEN_RULE, DETAIL_READ_RULE, RETURN_RULE]);
    const rows = [{ title: "High Mixer", price: "$500.00" }, { title: "Low Mixer", price: "$150.00" }];
    let screen: "list" | "detail" = "list";
    let activeTitle = "";
    const listView: EnvironmentView = {
      settled: true, context: { screen: "mixer_results" },
      nodes: [
        { ref: "grid", attributes: { role: "grid", label: "Mixers" }, actions: ["read_list"] },
        { ref: "disclosure", attributes: { role: "disclosure", label: "Specifications" }, actions: ["toggle_section"] },
        ...rows.map((row, idx) => ({ ref: `item-${String(idx)}`, attributes: { role: "item", label: row.title, price: row.price }, actions: ["activate"] as const }))
      ]
    };
    const detailView = (title: string): EnvironmentView => ({
      settled: true, context: { screen: "mixer_detail" },
      nodes: [
        { ref: "specs", attributes: { role: "list", label: title }, actions: ["read_list"] },
        { ref: "back", attributes: { role: "control", label: "Back" }, actions: ["back"] }
      ]
    });
    const opened: string[] = [];
    const actions: string[] = [];
    const goal: ForEachGoalSpec = {
      id: "unbounded-drill", kind: "for_each", returnToSource: true,
      source: { id: "src", kind: "extract_data", fields: ["title", "price"], extraction: { sort: { field: "price", direction: "asc", applyInEnvironment: true } } },
      itemGoal: { id: "det", kind: "extract_data", fields: ["warranty"] }
    };
    const outcome = await runSymbolicFluxNode({
      environment: env, kb, goal, options: RUN_OPTS,
      getView: () => (screen === "list" ? listView : detailView(activeTitle)),
      dispatch: (req) => {
        actions.push(req.action);
        if (req.action === "read_list") {
          return screen === "list"
            ? { ok: true, data: { rows, coverage: { more: true } }, view: listView }
            : { ok: true, data: { rows: [{ warranty: "2y" }], coverage: { more: false } }, view: detailView(activeTitle) };
        }
        if (req.action === "activate") {
          activeTitle = req.targetRef === "item-0" ? "High Mixer" : "Low Mixer";
          opened.push(activeTitle);
          screen = "detail";
          return { ok: true, view: detailView(activeTitle) };
        }
        screen = "list";
        return { ok: true, view: listView };
      }
    });
    expect(outcome.status).toBe("achieved");
    expect(actions).not.toContain("toggle_section");
    expect(opened).toEqual(["Low Mixer", "High Mixer"]);
  });

  it("applies genuine in-environment sort FIRST whenever a sort control exists and can be applied", async () => {
    const env = makeCatalogEnv();
    const kb = makeKb(env, [SORT_FACT_RULE, SORT_RULE, READ_RULE]);
    let isSorted = false;
    const buildView = (): EnvironmentView => ({
      settled: true, context: { screen: isSorted ? "mixer_results_sorted" : "mixer_results" },
      nodes: [
        ...(isSorted ? [{ ref: "sorted-badge", attributes: { role: "status", status: "sorted_results", label: "Sorted" } }] : []),
        { ref: "sort-btn", attributes: { role: "control", label: "Sort by price" }, actions: ["sort"] },
        { ref: "grid", attributes: { role: "grid", label: "Stand Mixers" }, actions: ["read_list"] }
      ]
    });
    const actionsRun: string[] = [];
    const goal: ExtractDataGoalSpec = {
      id: "sort-then-read", kind: "extract_data", fields: ["title", "price"],
      extraction: { batchLimit: 1, sort: { field: "price", direction: "asc", applyInEnvironment: true } }
    };
    const outcome = await runSymbolicFluxNode({
      environment: env, kb, goal, options: RUN_OPTS, getView: buildView,
      dispatch: (req) => {
        actionsRun.push(req.action);
        if (req.action === "sort") {
          isSorted = true;
          return { ok: true, view: buildView() };
        }
        return { ok: true, data: { rows: [{ title: "Mini Mixer", price: "$199.00" }, { title: "Pro Mixer", price: "$499.00" }], coverage: { more: false } }, view: buildView() };
      }
    });
    expect(outcome.status).toBe("achieved");
    expect(actionsRun).toEqual(["sort", "read_list"]);

    // Verify for_each also waits for an applicable sort control even when rows already exist.
    isSorted = false;
    const forEachGoal: ForEachGoalSpec = {
      id: "sort-before-drill", kind: "for_each", limit: 1,
      source: { id: "src", kind: "extract_data", fields: ["title", "price"], extraction: { rowLimit: 1, sort: { field: "price", direction: "asc", applyInEnvironment: true } } },
      itemGoal: { id: "det", kind: "extract_data", fields: ["warranty"] }
    };
    const wm = ingestEnvironmentView({ environment: env, view: buildView(), lexicon: kb.lexicon, groundText: (i) => groundAttributeText({ ...i, lexicon: kb.lexicon }), viewSequence: 0, observedAtMs: 0 });
    const inf = runStratifiedInference({ kb, workingMemory: wm });
    const step = decideNextSymbolicStep({
      kb, environment: env, workingMemory: wm, inferenceState: inf, goal: forEachGoal,
      dataReturned: [{ rows: [{ title: "Pro Mixer", price: "$499.00" }, { title: "Mini Mixer", price: "$199.00" }], coverage: { more: false } }],
      nowMs: 1_000
    });
    expect(step.status).toBe("act");
    expect(step.action?.action).toBe("sort");
    expect(step.forEachAction).toBe("extract_source");
  });

  it("falls back to local sort in driver when a custom decider emits knowledge_gap after rows are collected", async () => {
    const env = makeCatalogEnv();
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0], env);
    const view: EnvironmentView = {
      settled: true, context: { screen: "mixer_results" },
      nodes: [
        { ref: "grid", attributes: { role: "grid", label: "Mixers" }, actions: ["read_list"] },
        { ref: "faq", attributes: { role: "disclosure", label: "FAQ" }, actions: ["toggle_section"] }
      ]
    };
    const goal: ExtractDataGoalSpec = {
      id: "driver-fallback-extract", kind: "extract_data", fields: ["title", "price"],
      extraction: { sort: { field: "price", direction: "asc", applyInEnvironment: true } }
    };
    let stepCalls = 0;
    const actionsRun: string[] = [];
    const outcome = await runSymbolicFluxNode({
      environment: env, kb, goal, options: RUN_OPTS, getView: () => view,
      decideStep: (stepInput) => {
        stepCalls += 1;
        if (stepCalls === 1) {
          const gridId = [...stepInput.workingMemory.nodes.keys()].find((id) => stepInput.workingMemory.resolveRef(id) === "grid")!;
          return {
            status: "act", goalEvaluation: { truth: "unknown", details: "read list" },
            action: { action: "read_list", targetNodeId: gridId, params: {}, safety: "read_only", requiresPermission: false, actionKey: `read_list::${gridId}::{}` },
            proofTree: { id: "p1", snapshotId: stepInput.workingMemory.snapshotId, modelDigest: kb.modelDigest, stepIndex: 0, decidedAtMs: 0, goalId: goal.id!, derivation: [], runnerUps: [] }
          };
        }
        return {
          status: "knowledge_gap", goalEvaluation: { truth: "unknown", details: "no sort control", activeSubgoal: goal },
          proofTree: { id: "p2", snapshotId: stepInput.workingMemory.snapshotId, modelDigest: kb.modelDigest, stepIndex: 1, decidedAtMs: 1_000, goalId: goal.id!, derivation: [], runnerUps: [] },
          gap: { id: "gap-sort", kind: "unknown_action_effect", stepIndex: 1, snapshotId: stepInput.workingMemory.snapshotId, detectedAtMs: 1_000, summary: "No sort rule available.", proofTreeId: "p2" }
        };
      },
      dispatch: (req) => {
        actionsRun.push(req.action);
        return { ok: true, data: { rows: [{ title: "B", price: "$300" }, { title: "A", price: "$100" }], coverage: { more: true } }, view };
      }
    });
    expect(outcome.status).toBe("achieved");
    expect(actionsRun).toEqual(["read_list"]);
    const shaped = shapeSymbolicRunOutputs(outcome.dataReturned, { goal, kb }) as { rows: { title: string }[] };
    expect(shaped.rows.map((r) => r.title)).toEqual(["A", "B"]);
  });

  it("still reads batch 2 when batchLimit is unmet and still refutes genuinely missing required columns", async () => {
    const env = makeCatalogEnv();
    const kb = makeKb(env, [READ_RULE, NEXT_RULE]);
    let batch = 1;
    const makeView = (): EnvironmentView => ({
      settled: true, context: { screen: `results_batch_${String(batch)}` },
      nodes: [
        { ref: "grid", attributes: { role: "grid", label: "Mixers" }, actions: ["read_list"] },
        ...(batch === 1 ? [{ ref: "next", attributes: { role: "control", label: "Next" }, actions: ["next_page"] as const }] : [])
      ]
    });
    const actionsRun: string[] = [];
    const goal: ExtractDataGoalSpec = {
      id: "two-batch-sorted", kind: "extract_data", fields: ["title", "price"],
      extraction: { batchLimit: 2, sort: { field: "price", direction: "asc", applyInEnvironment: true } }
    };
    const outcome = await runSymbolicFluxNode({
      environment: env, kb, goal, options: RUN_OPTS, getView: makeView,
      dispatch: (req) => {
        actionsRun.push(req.action);
        if (req.action === "next_page") {
          batch = 2;
          return { ok: true, view: makeView() };
        }
        const data: JsonValue = batch === 1
          ? { rows: [{ title: "Batch1 High", price: "$400" }], coverage: { more: true } }
          : { rows: [{ title: "Batch2 Low", price: "$100" }], coverage: { more: false } };
        return { ok: true, data, view: makeView() };
      }
    });
    expect(outcome.status).toBe("achieved");
    expect(actionsRun).toEqual(["read_list", "next_page", "read_list"]);
    const shaped = shapeSymbolicRunOutputs(outcome.dataReturned, { goal, kb }) as { rows: { title: string }[] };
    expect(shaped.rows.map((r) => r.title)).toEqual(["Batch2 Low", "Batch1 High"]);

    const wm = ingestEnvironmentView({ environment: env, view: makeView(), lexicon: kb.lexicon, viewSequence: 0, observedAtMs: 0 });
    const inf = runStratifiedInference({ kb, workingMemory: wm });
    const refuted = evaluateGoalSatisfaction(
      goal, inf, wm, [{ rows: [{ title: "Only Title" }], coverage: { more: false } }],
      { batchesRead: 2, distinctPagesRead: 2, hasNextBatchControl: false, hasUnreadListOnCurrentView: false }
    );
    expect(refuted.truth).toBe("false");
  });

  it("recovers via local sort fallback when a sort control is already tried/suppressed with no sorted_results", () => {
    const env = makeCatalogEnv();
    const kb = makeKb(env, [SORT_RULE, OPEN_RULE]);
    const view: EnvironmentView = {
      settled: true, context: { screen: "mixer_results" },
      nodes: [
        { ref: "sort-btn", attributes: { role: "control", label: "Sort by price" }, actions: ["sort"] },
        { ref: "item-0", attributes: { role: "item", label: "Expensive Mixer", price: "$500" }, actions: ["activate"] },
        { ref: "item-1", attributes: { role: "item", label: "Cheap Mixer", price: "$150" }, actions: ["activate"] }
      ]
    };
    const wm = ingestEnvironmentView({ environment: env, view, lexicon: kb.lexicon, groundText: (i) => groundAttributeText({ ...i, lexicon: kb.lexicon }), viewSequence: 0, observedAtMs: 0 });
    const inf = runStratifiedInference({ kb, workingMemory: wm });
    const sortNodeId = [...wm.nodes.keys()].find((id) => wm.resolveRef(id) === "sort-btn")!;
    const goal: ForEachGoalSpec = {
      id: "broken-sort-drill", kind: "for_each", limit: 1,
      source: { id: "src", kind: "extract_data", fields: ["title", "price"], extraction: { rowLimit: 1, sort: { field: "price", direction: "asc", applyInEnvironment: true } } },
      itemGoal: { id: "det", kind: "extract_data", fields: ["warranty"] }
    };
    const decision = decideNextSymbolicStep({
      kb, environment: env, workingMemory: wm, inferenceState: inf, goal,
      dataReturned: [{ rows: [{ title: "Expensive Mixer", price: "$500" }, { title: "Cheap Mixer", price: "$150" }], coverage: { more: true } }],
      history: [{ stepIndex: 0, stateSignature: wm.stateSignature, goalId: "src", actionKey: `sort::${sortNodeId}::{}`, action: "sort", targetNodeId: sortNodeId }],
      nowMs: 2_000
    });
    expect(decision.status).toBe("act");
    expect(decision.forEachAction).toBe("open_next_item");
    expect(decision.forEachUpdate?.activeItemId).toBe("Cheap Mixer");
    expect(wm.resolveRef(decision.action!.targetNodeId!)).toBe("item-1");
  });
});
