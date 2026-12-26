import { describe, expect, it } from "vitest";
import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
import type {
  ConditionClause, ConnectionRule, FactAtom, FactTerm, GoalSpec,
  KnowledgePackDigestInput, TransitionRule
} from "@fluxiq/contracts/connections";
import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { DEFAULT_MAX_CONSECUTIVE_NO_PROGRESS_PROBES } from "../../knowledge-gap/index.ts";
import { buildActionKey, decideNextSymbolicStep, shapeSymbolicRunOutputs } from "../../planner/index.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";
import { createSymbolicRepeatGuard, runSymbolicFluxNode } from "../index.ts";

const lit = (value: string | number | boolean | null): FactTerm => ({ kind: "literal", value });
const v = (name: string, valueType?: string): FactTerm =>
  valueType !== undefined ? { kind: "variable", name, valueType } : { kind: "variable", name };
const atom = (predicate: string, ...args: FactTerm[]): FactAtom => ({ predicate, args });
const when = (factAtom: FactAtom, expectedTruth: "true" | "false" | "unknown" = "true"): ConditionClause => ({
  atom: factAtom,
  expectedTruth
});
const prov = (specificity: number, supportCount = 10) => ({
  supportCount, distinctContextCount: 3, logicalCounterexampleCount: 0, environmentFaultCount: 0,
  specificity, recencyMs: 1_000, linguisticMatchStrength: 1,
  supportIds: ["wave26"], logicalCounterexampleIds: [], source: "wave26"
});
const mkRule = (
  id: string,
  clauses: readonly ConditionClause[],
  action: TransitionRule["do"],
  opts: { readonly expect?: TransitionRule["expect"]; readonly supportCount?: number } = {}
): TransitionRule => ({
  kind: "transition", id, name: id, layer: "l2_environment", evidenceGrade: "validated",
  provenance: prov(clauses.length, opts.supportCount), when: [...clauses], do: action,
  expect: opts.expect ?? [], safety: "read_only", enabled: true
});
const mkFact = (id: string, clauses: readonly ConditionClause[], assert: FactAtom): ConnectionRule => ({
  kind: "fact", id, name: id, stratum: 0, layer: "l2_environment", evidenceGrade: "validated",
  provenance: prov(clauses.length, 3), when: [...clauses], assert, assertTruth: "true", enabled: true
});

function createWave26Env(opts?: { readonly explorableClick?: boolean }) {
  return defineEnvironment({
    id: "wave26-env",
    title: "Wave 26 Test Environment",
    runtime: "neutral",
    attributes: {
      role: { weight: 3, compare: "exact" },
      code: { weight: 4, compare: "exact" },
      label: { weight: 4, compare: "text" },
      marker: { weight: 2, compare: "exact" },
      status: { state: true },
      expanded: { state: true },
      haspopup: { state: true }
    },
    identity: { idFrom: ["code", "role", "label"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
    actions: {
      read: {
        description: "Inspect a single shown node.",
        params: z.object({ target: environmentNodeId() }),
        returns: "data",
        offeredOn: "shown",
        explorable: true
      },
      read_list: {
        description: "Read rows from a collection node.",
        params: z.object({ target: environmentNodeId() }),
        returns: "data"
      },
      click: {
        description: "Click a non-repeatable control.",
        params: z.object({ target: environmentNodeId() }),
        returns: "view",
        explorable: opts?.explorableClick ?? true
      },
      sort: {
        description: "Apply a sort option.",
        params: z.object({ target: environmentNodeId() }),
        returns: "view"
      }
    },
    guidance: { instructions: "Operate controls and extract rows deterministically." },
    words: { view: "screen", node: "item" }
  });
}

function buildKb(env: ReturnType<typeof createWave26Env>, rules: readonly ConnectionRule[]) {
  const payload: KnowledgePackDigestInput = {
    schemaVersion: "1.0.0", id: "test.wave26.core", version: "0.1.0", name: "Wave 26 Pack",
    layer: "l2_environment", dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id], facts: [], lexicon: [], rules: [...rules]
  };
  return compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, { ...payload, digest: computeKnowledgePackDigest(payload) }], env);
}

const RUN_OPTS = { offlineEngine: false, recordings: false, teacherOnGap: "off" as const };
const SEARCH_FACT_RULE = mkFact(
  "w26.fact.search",
  [when(atom("node_attr", v("n", "nodeId"), lit("status"), lit("search_results")))],
  atom("view_state", lit("search_results"))
);
const SORTED_FACT_RULE = mkFact(
  "w26.fact.sorted",
  [when(atom("node_attr", v("n", "nodeId"), lit("status"), lit("sorted_results")))],
  atom("view_state", lit("sorted_results"))
);
const READ_GRID_RULE = mkRule(
  "w26.read-grid",
  [when(atom("active_goal_kind", lit("extract_data"))), when(atom("offers_action", v("list", "nodeId"), lit("read_list")))],
  { action: "read_list", target: v("list", "nodeId") },
  { supportCount: 20 }
);
const OPEN_SORT_TRIGGER_RULE = mkRule(
  "w26.open-sort-trigger",
  [
    when(atom("view_state", lit("sorted_results")), "unknown"),
    when(atom("node_attr", v("btn", "nodeId"), lit("marker"), lit("sort_trigger"))),
    when(atom("offers_action", v("btn", "nodeId"), lit("click")))
  ],
  { action: "click", target: v("btn", "nodeId") },
  { supportCount: 40 }
);
const EXTRACT_ONLY_SORT_TRIGGER_RULE = mkRule(
  "w26.extract-sort-trigger",
  [
    when(atom("active_goal_kind", lit("extract_data"))),
    when(atom("view_state", lit("sorted_results")), "unknown"),
    when(atom("node_attr", v("btn", "nodeId"), lit("marker"), lit("sort_trigger"))),
    when(atom("offers_action", v("btn", "nodeId"), lit("click")))
  ],
  { action: "click", target: v("btn", "nodeId") },
  { supportCount: 35 }
);

function makeReadNoiseNodes(count: number): EnvironmentNode[] {
  return Array.from({ length: count }, (_, i) => ({
    ref: `noise_${String(i)}`,
    attributes: { role: "item", code: `noise_${String(i)}`, label: `Catalog entry ${String(i)}` }
  }));
}

function makeDriftNodes(clicks: number): EnvironmentNode[] {
  return clicks === 0
    ? []
    : [{
        ref: `panel_v${String(clicks)}`,
        attributes: { role: "region", code: `panel_v${String(clicks)}`, label: `Panel revision ${String(clicks)}` }
      }];
}

describe("Wave 26: repeat-fallback probe budget and short-cycle sort degradation", () => {
  it("honestly increments consecutiveNoProgressProbes across repeated act -> repeatGuard refusal -> safe_probe fallbacks and stops at the budget", async () => {
    const env = createWave26Env({ explorableClick: false });
    const kb = buildKb(env, []);
    const goal: GoalSpec = {
      id: "goal_unreachable",
      kind: "achieve_facts",
      facts: [when(atom("context_matches", lit("done"), lit("yes")))]
    };
    const btnCount = DEFAULT_MAX_CONSECUTIVE_NO_PROGRESS_PROBES + 5;
    const view: EnvironmentView = {
      settled: true,
      context: { stage: "stuck" },
      nodes: [
        ...Array.from({ length: btnCount }, (_, i) => ({
          ref: `btn_${String(i)}`,
          attributes: { role: "button", code: `btn_${String(i)}`, label: `Control ${String(i)}`, marker: `btn_${String(i)}` },
          actions: ["click"]
        })),
        ...makeReadNoiseNodes(12)
      ]
    };
    const wm = ingestEnvironmentView({ environment: env, view, lexicon: [], viewSequence: 0, observedAtMs: 0 });
    const btnNodeIds = Array.from({ length: btnCount }, (_, i) =>
      [...wm.nodes.values()].find((n) => n.attributes.code === `btn_${String(i)}`)!.nodeId
    );
    // Pre-record every btn_k as already looped 3 times with zero data so each act decision hits short_cycle_detected.
    const guard = createSymbolicRepeatGuard();
    let step = 0;
    for (const nodeId of btnNodeIds) {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        guard.record({
          stepIndex: step,
          action: "click",
          targetNodeId: nodeId,
          params: {},
          beforeStateSignature: `pre_${String(step)}`,
          afterStateSignature: `pre_${String(step + 1)}`
        });
        step += 1;
      }
    }

    let currentActIdx = 0;
    let mainActDecisions = 0;
    const dispatchedActions: string[] = [];
    const outcome = await runSymbolicFluxNode({
      environment: env,
      kb,
      goal,
      repeatGuard: guard,
      options: RUN_OPTS,
      getView: () => view,
      dispatch: (req) => {
        dispatchedActions.push(req.action);
        return { ok: true, data: { text: "unchanged" }, view };
      },
      onGapResolution: () => {
        currentActIdx += 1;
      },
      decideStep: (stepInput) => {
        // Propose the current blocked control on the main step; once repeatGuard suppresses it in fallback,
        // drop to knowledge_gap so every iteration executes act -> repeatGuard refusal -> safe_probe fallback.
        const candidateBtn = btnNodeIds[Math.min(currentActIdx, btnNodeIds.length - 1)]!;
        if (stepInput.suppressedActionKeys?.has(buildActionKey("click", candidateBtn, {})) === true) {
          return {
            status: "knowledge_gap",
            goalEvaluation: { truth: "unknown", details: "no untried act" },
            gap: {
              id: `gap_${String(stepInput.workingMemory.stepIndex)}`,
              kind: "missing_decomposition",
              stepIndex: stepInput.workingMemory.stepIndex,
              snapshotId: stepInput.workingMemory.snapshotId,
              detectedAtMs: 0,
              summary: "No untried rule remains.",
              goal: atom("context_matches", lit("done"), lit("yes")),
              proofTreeId: `pt_${String(stepInput.workingMemory.stepIndex)}`
            },
            proofTree: {
              id: `pt_${String(stepInput.workingMemory.stepIndex)}`,
              snapshotId: stepInput.workingMemory.snapshotId,
              modelDigest: kb.modelDigest,
              stepIndex: stepInput.workingMemory.stepIndex,
              decidedAtMs: 0,
              goalId: "goal_unreachable",
              derivation: [],
              runnerUps: []
            }
          };
        }
        mainActDecisions += 1;
        return {
          status: "act",
          goalEvaluation: { truth: "unknown", details: "retry blocked control" },
          action: {
            action: "click",
            targetNodeId: candidateBtn,
            params: {},
            safety: "read_only",
            requiresPermission: false,
            actionKey: buildActionKey("click", candidateBtn, {})
          },
          requiresPermission: false,
          proofTree: {
            id: `pt_act_${candidateBtn}`,
            snapshotId: stepInput.workingMemory.snapshotId,
            modelDigest: kb.modelDigest,
            stepIndex: stepInput.workingMemory.stepIndex,
            decidedAtMs: 0,
            goalId: "goal_unreachable",
            derivation: [],
            runnerUps: []
          }
        };
      }
    });

    expect(outcome.status).toBe("failed");
    expect(outcome.endingCode).toBe("short_cycle_detected");
    expect(mainActDecisions).toBe(DEFAULT_MAX_CONSECUTIVE_NO_PROGRESS_PROBES + 1);
    expect(dispatchedActions).toHaveLength(DEFAULT_MAX_CONSECUTIVE_NO_PROGRESS_PROBES);
    expect(dispatchedActions.every((a) => a === "read")).toBe(true);
  });

  it("persists short_cycle_detected suppression on a looping non-sort button so passive read probes stop at the budget instead of looping", async () => {
    const env = createWave26Env({ explorableClick: false });
    const kb = buildKb(env, [
      mkRule(
        "w26.loop-btn",
        [
          when(atom("node_attr", v("btn", "nodeId"), lit("marker"), lit("loop_btn"))),
          when(atom("offers_action", v("btn", "nodeId"), lit("click")))
        ],
        { action: "click", target: v("btn", "nodeId") }
      )
    ]);
    const goal: GoalSpec = {
      id: "goal_never_reached",
      kind: "achieve_facts",
      facts: [when(atom("context_matches", lit("reached"), lit("yes")))]
    };
    let clicks = 0;
    const buildView = (): EnvironmentView => ({
      settled: true,
      context: { stage: "stuck" },
      nodes: [
        {
          ref: "loop_btn",
          attributes: { role: "button", code: "loop_btn", label: "Toggle panel", marker: "loop_btn" },
          actions: ["click"]
        },
        ...makeDriftNodes(clicks),
        ...makeReadNoiseNodes(15)
      ]
    });
    const dispatched: string[] = [];
    const outcome = await runSymbolicFluxNode({
      environment: env,
      kb,
      goal,
      options: RUN_OPTS,
      getView: buildView,
      dispatch: (req) => {
        dispatched.push(req.action);
        if (req.action === "click") clicks += 1;
        return { ok: true, ...(req.action === "read" ? { data: { text: "ambient" } } : {}), view: buildView() };
      }
    });

    expect(outcome.status).toBe("waiting_for_person");
    expect(dispatched.filter((a) => a === "click")).toHaveLength(3);
    expect(dispatched.filter((a) => a === "read")).toHaveLength(DEFAULT_MAX_CONSECUTIVE_NO_PROGRESS_PROBES);
    expect(outcome.reason).toContain(`stopped safe probing after ${String(DEFAULT_MAX_CONSECUTIVE_NO_PROGRESS_PROBES)}`);
  });

  it("suppresses a looping sort toggle on short_cycle_detected, degrades sorted_results to local sort, and achieves via read_list (ThermoWorks/Dermstore shape)", async () => {
    const env = createWave26Env();
    const kb = buildKb(env, [
      SEARCH_FACT_RULE,
      OPEN_SORT_TRIGGER_RULE,
      EXTRACT_ONLY_SORT_TRIGGER_RULE,
      READ_GRID_RULE
    ]);
    const rows = [
      { title: "Probe High", price: "$99.00" },
      { title: "Probe Low", price: "$24.00" },
      { title: "Probe Mid", price: "$59.00" }
    ];
    const goal: GoalSpec = {
      id: "seq-sorted-loop",
      kind: "sequence",
      steps: [
        { id: "s0", kind: "achieve_facts", facts: [when(atom("view_state", lit("search_results")))] },
        { id: "s1", kind: "achieve_facts", facts: [when(atom("view_state", lit("sorted_results")))], inputBindings: { sortOption: "price low to high" } },
        {
          id: "s2", kind: "extract_data", fields: ["title", "price"],
          extraction: { batchLimit: 1, sort: { field: "price", direction: "asc", applyInEnvironment: true } }
        }
      ]
    };

    for (const settled of [true, false] as const) {
      let clicks = 0;
      let expanded = false;
      const buildView = (): EnvironmentView => ({
        settled,
        context: { screen: "search" },
        nodes: [
          { ref: "sr_badge", attributes: { role: "status", code: "sr_badge", status: "search_results", label: "Results" } },
          {
            ref: "open_sort_btn",
            attributes: {
              role: "button",
              code: "open_sort_btn",
              label: "Sort",
              marker: "sort_trigger",
              expanded,
              haspopup: "listbox"
            },
            actions: ["click"]
          },
          ...makeDriftNodes(clicks),
          { ref: "grid", attributes: { role: "grid", code: "grid", label: "Products" }, actions: ["read_list"] },
          ...makeReadNoiseNodes(10)
        ]
      });
      const dispatched: string[] = [];
      const outcome = await runSymbolicFluxNode({
        environment: env,
        kb,
        goal,
        options: RUN_OPTS,
        getView: buildView,
        dispatch: (req) => {
          dispatched.push(req.action);
          if (req.action === "click") {
            clicks += 1;
            expanded = !expanded;
            return { ok: true, view: buildView() };
          }
          if (req.action === "read") {
            return { ok: true, data: { text: "ambient" }, view: buildView() };
          }
          return { ok: true, data: { rows, coverage: { more: false } }, view: buildView() };
        }
      });

      expect(outcome.status, `settled=${String(settled)}: ${outcome.endingCode}: ${outcome.reason ?? ""}`).toBe("achieved");
      expect(dispatched.filter((a) => a === "click"), `settled=${String(settled)}`).toHaveLength(3);
      expect(dispatched.filter((a) => a === "read_list"), `settled=${String(settled)}`).toHaveLength(1);
      // Settled view degrades immediately with zero passive reads; unsettled view degrades after 1 probe.
      expect(dispatched.filter((a) => a === "read"), `settled=${String(settled)}`).toHaveLength(settled ? 0 : 1);
      const shaped = shapeSymbolicRunOutputs(outcome.dataReturned, { goal, kb }) as { rows: { title: string; price: string }[] };
      expect(shaped.rows.map((r) => r.title), `settled=${String(settled)}`).toEqual([
        "Probe Low",
        "Probe Mid",
        "Probe High"
      ]);
    }
  });

  it("still tries a separate untried collapsed sort disclosure after short_cycle_detected before degrading", async () => {
    const env = createWave26Env();
    const kb = buildKb(env, [
      SEARCH_FACT_RULE,
      SORTED_FACT_RULE,
      OPEN_SORT_TRIGGER_RULE,
      mkRule(
        "w26.apply-sort",
        [when(atom("view_state", lit("sorted_results")), "unknown"), when(atom("offers_action", v("opt", "nodeId"), lit("sort")))],
        { action: "sort", target: v("opt", "nodeId") },
        { supportCount: 30 }
      ),
      READ_GRID_RULE
    ]);
    let clicks = 0;
    let backupOpened = false;
    let isSorted = false;
    const buildView = (): EnvironmentView => ({
      settled: true,
      context: { screen: "search" },
      nodes: [
        { ref: "sr_badge", attributes: { role: "status", code: "sr_badge", status: "search_results", label: "Results" } },
        ...(isSorted ? [{ ref: "sorted_badge", attributes: { role: "status", code: "sorted_badge", status: "sorted_results", label: "Sorted" } }] : []),
        {
          ref: "bad_sort_btn",
          attributes: { role: "button", code: "bad_sort_btn", label: "Sort", marker: "sort_trigger", expanded: false, haspopup: "listbox" },
          actions: ["click"]
        },
        ...makeDriftNodes(clicks),
        {
          ref: "backup_sort_btn",
          attributes: { role: "button", code: "backup_sort_btn", label: "Sort options", expanded: backupOpened, haspopup: "menu" },
          actions: ["click"]
        },
        ...(backupOpened ? [{ ref: "sort_asc", attributes: { role: "option", code: "sort_asc", label: "Price ascending" }, actions: ["sort"] }] : []),
        { ref: "grid", attributes: { role: "grid", code: "grid", label: "Products" }, actions: ["read_list"] }
      ]
    });
    const goal: GoalSpec = {
      id: "seq-backup-sort",
      kind: "sequence",
      steps: [
        { id: "s0", kind: "achieve_facts", facts: [when(atom("view_state", lit("search_results")))] },
        { id: "s1", kind: "achieve_facts", facts: [when(atom("view_state", lit("sorted_results")))] },
        { id: "s2", kind: "extract_data", fields: ["title", "price"], extraction: { batchLimit: 1, sort: { field: "price", direction: "asc", applyInEnvironment: true } } }
      ]
    };
    const dispatched: string[] = [];
    const outcome = await runSymbolicFluxNode({
      environment: env,
      kb,
      goal,
      options: RUN_OPTS,
      getView: buildView,
      dispatch: (req) => {
        dispatched.push(`${req.action}:${req.targetRef ?? ""}`);
        if (req.targetRef === "bad_sort_btn") clicks += 1;
        else if (req.targetRef === "backup_sort_btn") backupOpened = true;
        else if (req.action === "sort") isSorted = true;
        return {
          ok: true,
          view: buildView(),
          ...(req.action === "read_list" ? { data: { rows: [{ title: "A", price: "$10" }], coverage: { more: false } } } : {})
        };
      }
    });

    expect(outcome.status).toBe("achieved");
    expect(dispatched).toEqual([
      "click:bad_sort_btn",
      "click:bad_sort_btn",
      "click:bad_sort_btn",
      "click:backup_sort_btn",
      "sort:sort_asc",
      "read_list:grid"
    ]);
  });

  it("still fails closed with endingCode: short_cycle_detected when no sort degrade or safe probe is available", async () => {
    const env = defineEnvironment({
      id: "wave26-no-probe-env",
      title: "Wave 26 No Probe Env",
      runtime: "neutral",
      attributes: {
        role: { weight: 3, compare: "exact" },
        code: { weight: 4, compare: "exact" },
        label: { weight: 4, compare: "text" },
        marker: { weight: 2, compare: "exact" }
      },
      identity: { idFrom: ["code"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
      actions: {
        click: {
          description: "Non-repeatable control.",
          params: z.object({ target: environmentNodeId() }),
          returns: "view",
          explorable: false
        }
      },
      guidance: { instructions: "Click controls." },
      words: { view: "screen", node: "item" }
    });
    const payload: KnowledgePackDigestInput = {
      schemaVersion: "1.0.0", id: "test.wave26.noprobes", version: "0.1.0", name: "Wave 26 No Probes",
      layer: "l2_environment", dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id], facts: [], lexicon: [],
      rules: [
        mkRule(
          "w26.dead-click",
          [
            when(atom("node_attr", v("btn", "nodeId"), lit("marker"), lit("dead_btn"))),
            when(atom("offers_action", v("btn", "nodeId"), lit("click")))
          ],
          { action: "click", target: v("btn", "nodeId") }
        )
      ]
    };
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, { ...payload, digest: computeKnowledgePackDigest(payload) }], env);
    let clicks = 0;
    const buildView = (): EnvironmentView => ({
      settled: true,
      context: { stage: "stuck" },
      nodes: [
        { ref: "dead_btn", attributes: { role: "button", code: "dead_btn", label: "Dead", marker: "dead_btn" }, actions: ["click"] },
        ...makeDriftNodes(clicks)
      ]
    });
    const dispatched: string[] = [];
    const outcome = await runSymbolicFluxNode({
      environment: env,
      kb,
      goal: { id: "never", kind: "achieve_facts", facts: [when(atom("context_matches", lit("done"), lit("yes")))] },
      options: RUN_OPTS,
      getView: buildView,
      dispatch: (req) => {
        dispatched.push(req.action);
        clicks += 1;
        return { ok: true, view: buildView() };
      },
      decideStep: (stepInput) => decideNextSymbolicStep({ ...stepInput, history: [] })
    });

    expect(outcome.status).toBe("failed");
    expect(outcome.endingCode).toBe("short_cycle_detected");
    expect(outcome.repeatGuardRefusal?.code).toBe("short_cycle_detected");
    expect(dispatched).toEqual(["click", "click", "click"]);
  });
});
