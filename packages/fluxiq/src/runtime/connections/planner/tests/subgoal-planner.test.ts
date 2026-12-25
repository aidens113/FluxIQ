import { describe, expect, it } from "vitest";
import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
import type {
  ActionSafetyLevel,
  ConditionClause,
  FactAtom,
  FactTerm,
  GoalSpec,
  KnowledgePack,
  KnowledgePackDigestInput,
  MethodRule,
  TransitionRule
} from "@fluxiq/contracts/connections";
import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";
import type { Environment, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { createSymbolicRepeatGuard, runSymbolicFluxNode } from "../../adapter/index.ts";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { groundAttributeText } from "../../grounding/index.ts";
import { runStratifiedInference } from "../../inference/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { isSafeExplorableCall, selectSafeProbeCandidate } from "../../knowledge-gap/index.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";
import { buildNodeWsdContextMap, decideNextSymbolicStep, runSymbolicBenchmarkLoop } from "../index.ts";

function lit(value: string | number | boolean | null): FactTerm {
  return { kind: "literal", value };
}

function v(name: string, valueType?: string): FactTerm {
  return valueType !== undefined ? { kind: "variable", name, valueType } : { kind: "variable", name };
}

function atom(predicate: string, ...args: FactTerm[]): FactAtom {
  return { predicate, args };
}

function clause(factAtom: FactAtom, expectedTruth?: "true" | "false" | "unknown"): ConditionClause {
  return expectedTruth !== undefined ? { atom: factAtom, expectedTruth } : { atom: factAtom };
}

function makeProvenance(specificity: number, supportCount = 5): TransitionRule["provenance"] {
  return {
    supportCount,
    distinctContextCount: 2,
    logicalCounterexampleCount: 0,
    environmentFaultCount: 0,
    specificity,
    recencyMs: 1_000,
    linguisticMatchStrength: 1,
    supportIds: ["ws6-test"],
    logicalCounterexampleIds: [],
    source: "ws6-test"
  };
}

function makeTrans(
  id: string,
  when: readonly ConditionClause[],
  action: string,
  target: FactTerm,
  safety: ActionSafetyLevel = "read_only",
  opts: { params?: Readonly<Record<string, FactTerm>>; expect?: TransitionRule["expect"]; supportCount?: number } = {}
): TransitionRule {
  return {
    kind: "transition",
    id,
    name: id,
    layer: "l2_environment",
    evidenceGrade: "validated",
    provenance: makeProvenance(when.length, opts.supportCount ?? 5),
    when: [...when],
    do: { action, target, ...(opts.params !== undefined ? { params: { ...opts.params } } : {}) },
    expect: opts.expect ? [...opts.expect] : [],
    safety,
    enabled: true
  };
}

function makeMethod(
  id: string,
  goalAtom: FactAtom,
  when: readonly ConditionClause[],
  steps: MethodRule["steps"],
  supportCount = 8
): MethodRule {
  return {
    kind: "method",
    id,
    name: id,
    layer: "l2_5_workspace",
    evidenceGrade: "promoted",
    provenance: makeProvenance(when.length, supportCount),
    goal: goalAtom,
    when: [...when],
    steps: [...steps],
    verify: [clause(goalAtom)],
    lineage: { derivedFromRules: [], derivedFromObservationIds: ["ws6-test"] },
    enabled: true
  };
}

function makePack(rules: KnowledgePack["rules"], extraLexicon: KnowledgePack["lexicon"] = []): KnowledgePack {
  const payload: KnowledgePackDigestInput = {
    schemaVersion: "1.0.0",
    id: "fluxiq.test.ws6-subgoal",
    version: "0.1.0",
    name: "WS-6 Subgoal Planner Pack",
    layer: "l2_environment",
    dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id],
    facts: [],
    lexicon: [...extraLexicon],
    rules: [...rules]
  };
  return { ...payload, digest: computeKnowledgePackDigest(payload) };
}

function createNeutralEnv(repeatableRead = true): Environment {
  return defineEnvironment({
    id: "ws6-neutral-env",
    title: "WS-6 Neutral Environment",
    runtime: "ws6-neutral",
    attributes: {
      role: { weight: 3, compare: "exact" },
      label: { weight: 4, compare: "text" },
      metricText: { weight: 2, compare: "text" },
      status: { state: true },
      section: { state: true },
      itemId: { weight: 3, compare: "exact" },
      disabled: { state: true, modelFormat: "flag" },
      hidden: { state: true, modelFormat: "flag" }
    },
    identity: { idFrom: ["role", "label", "itemId"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
    actions: {
      activate: {
        description: "Activate a control.",
        params: z.object({ target: environmentNodeId() }),
        returns: "view",
        explorable: true
      },
      enter_text: {
        description: "Enter query text into a field.",
        params: z.object({ target: environmentNodeId(), text: z.string() }),
        returns: "view"
      },
      read_list: {
        description: "Read structured rows from a collection.",
        params: z.object({ target: environmentNodeId() }),
        returns: "data",
        reads: ["label"],
        explorable: true,
        ...(repeatableRead ? { repeatable: true } : {})
      },
      read: {
        description: "Read a node or named fields.",
        params: z.object({
          target: environmentNodeId().optional(),
          fields: z.array(z.string()).optional()
        }),
        returns: "data",
        offeredOn: "shown",
        explorable: true
      }
    },
    guidance: { instructions: "Operate neutral controls." },
    words: { view: "screen", node: "item" }
  });
}

function ingest(env: Environment, kb: ReturnType<typeof compileKnowledgeBase>, view: EnvironmentView, seq = 0) {
  const ctxMap = buildNodeWsdContextMap(env, view, kb.lexicon);
  return ingestEnvironmentView({
    environment: env,
    view,
    lexicon: kb.lexicon,
    groundText: (input) => {
      const base = ctxMap.get(input.nodeId);
      return groundAttributeText({
        nodeId: input.nodeId,
        attribute: input.attribute,
        text: input.text,
        lexicon: input.lexicon ?? kb.lexicon,
        stepIndex: input.stepIndex,
        observedAtMs: input.observedAtMs,
        wsdContext: {
          ...(base?.role !== undefined ? { role: base.role } : {}),
          ...(base !== undefined && base.offeredActions.length > 0 ? { offeredActions: base.offeredActions } : {}),
          coOccurringConcepts: [input.attribute, ...(base?.coOccurringConcepts ?? [])]
        }
      });
    },
    viewSequence: seq,
    observedAtMs: seq * 1000
  });
}

describe("WS-6 subgoal-stack planner, latching, pagination, drill-down, repeat guard, and safe prober", () => {
  it("runs nav -> search -> sort -> extract 2 batches (repeatable read_list) -> stops before batch 3 without leaking outer constraints", () => {
    const env = createNeutralEnv(true);
    const rules: KnowledgePack["rules"] = [
      makeTrans(
        "l2.trans.nav-section",
        [
          clause(atom("active_goal_kind", lit("achieve_facts"))),
          clause(atom("input_binding", lit("targetSection"), v("sec", "string"))),
          clause(atom("matches_query", v("ctrl", "nodeId"), v("sec", "string"))),
          clause(atom("offers_action", v("ctrl", "nodeId"), lit("activate")))
        ],
        "activate",
        v("ctrl", "nodeId"),
        "read_only",
        { expect: [{ kind: "context_changed", field: "section", expectedValue: lit("research") }] }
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
        { params: { text: v("q", "string") } }
      ),
      makeTrans(
        "l2.trans.submit-search",
        [
          clause(atom("active_goal_kind", lit("achieve_facts"))),
          clause(atom("node_attr", v("field", "nodeId"), lit("role"), lit("search_input"))),
          clause(atom("node_attr", v("field", "nodeId"), lit("status"), lit("entered"))),
          clause(atom("phrase_concept", v("ctrl", "nodeId"), lit("search"), lit("neutral"))),
          clause(atom("offers_action", v("ctrl", "nodeId"), lit("activate")))
        ],
        "activate",
        v("ctrl", "nodeId"),
        "read_only",
        { expect: [{ kind: "context_changed", field: "screen", expectedValue: lit("search_results") }] }
      ),
      makeTrans(
        "l2.trans.apply-sort",
        [
          clause(atom("active_goal_kind", lit("achieve_facts"))),
          clause(atom("phrase_concept", v("ctrl", "nodeId"), lit("sort_control"), lit("neutral"))),
          clause(atom("offers_action", v("ctrl", "nodeId"), lit("activate")))
        ],
        "activate",
        v("ctrl", "nodeId"),
        "read_only",
        { expect: [{ kind: "context_changed", field: "sorted", expectedValue: lit("newest") }] }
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
        { supportCount: 3 }
      ),
      makeTrans(
        "l2.trans.next-batch",
        [
          clause(atom("active_goal_kind", lit("extract_data"))),
          clause(atom("phrase_concept", v("ctrl", "nodeId"), lit("next_batch"), lit("neutral"))),
          clause(atom("offers_action", v("ctrl", "nodeId"), lit("activate")))
        ],
        "activate",
        v("ctrl", "nodeId"),
        "read_only",
        { supportCount: 15 }
      )
    ];
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, makePack(rules)], env);

    const makeBatchView = (batchNum: number): EnvironmentView => ({
      settled: true,
      context: { screen: `results_batch_${String(batchNum)}`, sorted: "newest" },
      nodes: [
        { ref: `list-b${String(batchNum)}`, attributes: { role: "grid", label: `Records Batch ${String(batchNum)}` }, actions: ["read_list"] },
        { ref: `next-b${String(batchNum)}`, attributes: { role: "control", label: "More" }, actions: ["activate"] }
      ]
    });

    const views: Record<string, EnvironmentView> = {
      home: {
        settled: true,
        context: { screen: "home" },
        nodes: [{ ref: "nav-research", attributes: { role: "control", label: "Research Section" }, actions: ["activate"] }]
      },
      research: {
        settled: true,
        context: { screen: "research_home", section: "research" },
        nodes: [
          { ref: "search-box", attributes: { role: "search_input", label: "Query", status: "empty" }, actions: ["enter_text"] },
          { ref: "search-go", attributes: { role: "control", label: "Search" }, actions: ["activate"] }
        ]
      },
      research_entered: {
        settled: true,
        context: { screen: "research_home", section: "research" },
        nodes: [
          { ref: "search-box", attributes: { role: "search_input", label: "Query", status: "entered" }, actions: ["enter_text"] },
          { ref: "search-go", attributes: { role: "control", label: "Search" }, actions: ["activate"] }
        ]
      },
      results_unsorted: {
        settled: true,
        context: { screen: "search_results", sorted: "default" },
        nodes: [{ ref: "sort-newest", attributes: { role: "control", label: "Sort newest first" }, actions: ["activate"] }]
      },
      b1: makeBatchView(1),
      b2: makeBatchView(2),
      b3: makeBatchView(3)
    };

    let currentKey = "home";
    const visitedBatches: number[] = [];
    const actionsLog: string[] = [];

    const goal: GoalSpec = {
      id: "nav-search-sort-extract-2",
      kind: "sequence",
      // Put outer constraints & select that must NOT leak into nav/search/sort achieve_facts steps!
      constraints: [{ field: "score", operator: "gte", value: lit(20) }],
      select: { targetVar: "item", orderBy: "score", direction: "desc", limit: 2 },
      steps: [
        {
          id: "step-nav",
          kind: "achieve_facts",
          facts: [clause(atom("view_context", lit("section"), lit("research")))],
          inputBindings: { targetSection: "research" }
        },
        {
          id: "step-search",
          kind: "achieve_facts",
          facts: [clause(atom("view_context", lit("screen"), lit("search_results")))],
          inputBindings: { targetQuery: "symbolic planner" }
        },
        {
          id: "step-sort",
          kind: "achieve_facts",
          facts: [clause(atom("view_context", lit("sorted"), lit("newest")))]
        },
        {
          id: "step-extract",
          kind: "extract_data",
          fields: ["id", "title", "score"],
          extraction: { batchLimit: 2 }
        }
      ]
    };

    const result = runSymbolicBenchmarkLoop({
      environment: env,
      kb,
      goal,
      maxCycleSafeSteps: 12,
      world: {
        currentView: () => views[currentKey]!,
        perform: (action, params) => {
          actionsLog.push(`${action}:${String(params.target ?? "")}`);
          if (params.target === "nav-research") {
            currentKey = "research";
            return { ok: true };
          }
          if (params.target === "search-box") {
            currentKey = "research_entered";
            return { ok: true };
          }
          if (params.target === "search-go") {
            currentKey = "results_unsorted";
            return { ok: true };
          }
          if (params.target === "sort-newest") {
            currentKey = "b1";
            return { ok: true };
          }
          if (params.target === "list-b1") {
            visitedBatches.push(1);
            return {
              ok: true,
              data: {
                rows: [{ id: "r1", title: "Paper A", score: 25 }],
                coverage: { complete: true, more: true }
              }
            };
          }
          if (params.target === "next-b1") {
            currentKey = "b2";
            return { ok: true };
          }
          if (params.target === "list-b2") {
            visitedBatches.push(2);
            return {
              ok: true,
              data: {
                rows: [{ id: "r2", title: "Paper B", score: 30 }],
                coverage: { complete: true, more: true }
              }
            };
          }
          if (params.target === "next-b2") {
            currentKey = "b3";
            return { ok: true };
          }
          if (params.target === "list-b3") {
            visitedBatches.push(3);
            return { ok: true, data: { rows: [{ id: "r3", title: "Paper C", score: 40 }], coverage: { complete: true, more: false } } };
          }
          return { ok: false, error: `Unexpected target ${String(params.target)}` };
        }
      }
    });

    expect(result.status).toBe("achieved");
    expect(visitedBatches).toEqual([1, 2]);
    expect(currentKey).toBe("b2");
    expect(actionsLog).toEqual([
      "activate:nav-research",
      "enter_text:search-box",
      "activate:search-go",
      "activate:sort-newest",
      "read_list:list-b1",
      "activate:next-b1",
      "read_list:list-b2"
    ]);
    expect(result.trackingState?.batchesRead).toBe(2);
    expect([...(result.trackingState?.latchedStepIndices ?? [])].sort()).toEqual([0, 1, 2, 3]);
  });

  it("latches completed sequence steps even after leaving step 1's view (and respects latchCompleted: false)", () => {
    const env = createNeutralEnv();
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, makePack([])], env);
    const step1View: EnvironmentView = { settled: true, context: { section: "alpha" }, nodes: [] };
    const step2View: EnvironmentView = { settled: true, context: { section: "beta", stage: "done" }, nodes: [] };

    const seqGoal: GoalSpec = {
      id: "latched-seq",
      kind: "sequence",
      steps: [
        { id: "s1", kind: "achieve_facts", facts: [clause(atom("view_context", lit("section"), lit("alpha")))] },
        { id: "s2", kind: "achieve_facts", facts: [clause(atom("view_context", lit("stage"), lit("done")))] }
      ]
    };

    const wm1 = ingest(env, kb, step1View, 0);
    const inf1 = runStratifiedInference({ kb, workingMemory: wm1 });
    const d1 = decideNextSymbolicStep({ kb, workingMemory: wm1, inferenceState: inf1, goal: seqGoal, environment: env });
    expect(d1.latchedStepIndices?.has(0)).toBe(true);

    // On step 2 view, step 1's section="alpha" is GONE, yet latch keeps step 1 satisfied -> achieved!
    const wm2 = ingest(env, kb, step2View, 1);
    const inf2 = runStratifiedInference({ kb, workingMemory: wm2 });
    const d2 = decideNextSymbolicStep({
      kb,
      workingMemory: wm2,
      inferenceState: inf2,
      goal: seqGoal,
      runState: {
        ...(d1.latchedStepIndices !== undefined ? { latchedStepIndices: d1.latchedStepIndices } : {})
      },
      environment: env
    });
    expect(d2.status).toBe("achieved");
    expect(d2.latchedStepIndices?.has(0)).toBe(true);
    expect(d2.latchedStepIndices?.has(1)).toBe(true);

    // With latchCompleted: false, leaving step 1's view regresses to step 1!
    const unlatchedGoal: GoalSpec = { ...seqGoal, latchCompleted: false };
    const d3 = decideNextSymbolicStep({
      kb,
      workingMemory: wm2,
      inferenceState: inf2,
      goal: unlatchedGoal,
      runState: { latchedStepIndices: new Set([0]) },
      environment: env
    });
    expect(d3.status).not.toBe("achieved");
    expect(d3.goalEvaluation.activeSubgoal?.id).toBe("s1");
  });

  it("expands MethodRule { kind: 'subgoal' } stacks and catches cyclic subgoals", () => {
    const env = createNeutralEnv();
    const methodOuter = makeMethod(
      "m.outer",
      atom("workflow_status", lit("completed")),
      [],
      [
        { kind: "subgoal", goal: atom("prereq_ready", lit("yes")) },
        { kind: "action", action: { action: "activate", target: v("ctrl", "nodeId") } }
      ]
    );
    const methodInner = makeMethod(
      "m.inner",
      atom("prereq_ready", lit("yes")),
      [clause(atom("offers_action", v("ctrl", "nodeId"), lit("activate")))],
      [{ kind: "action", action: { action: "activate", target: v("ctrl", "nodeId") } }]
    );
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, makePack([methodOuter, methodInner])], env);
    const view: EnvironmentView = {
      settled: true,
      context: { screen: "start" },
      nodes: [{ ref: "btn-prep", attributes: { role: "control", label: "Prepare" }, actions: ["activate"] }]
    };
    const wm = ingest(env, kb, view, 0);
    const inf = runStratifiedInference({ kb, workingMemory: wm });
    const goal: GoalSpec = {
      id: "subgoal-stack-goal",
      kind: "achieve_facts",
      facts: [clause(atom("workflow_status", lit("completed")))]
    };

    const decision = decideNextSymbolicStep({ kb, workingMemory: wm, inferenceState: inf, goal, environment: env });
    expect(decision.status).toBe("act");
    expect(decision.proofTree.winner?.ruleId).toBe("m.inner");
    expect(decision.subgoalStack).toHaveLength(1);
    expect(decision.subgoalStack?.[0]?.ruleId).toBe("m.outer");
    expect(decision.subgoalStack?.[0]?.goal.predicate).toBe("prereq_ready");

    // Cyclic MethodRules must terminate cleanly with cycleDetected: true.
    const cycleA = makeMethod("m.cyc.a", atom("goal_a", lit("1")), [], [{ kind: "subgoal", goal: atom("goal_b", lit("1")) }]);
    const cycleB = makeMethod("m.cyc.b", atom("goal_b", lit("1")), [], [{ kind: "subgoal", goal: atom("goal_a", lit("1")) }]);
    const cycKb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, makePack([cycleA, cycleB])], env);
    const cycInf = runStratifiedInference({ kb: cycKb, workingMemory: wm });
    const cycDec = decideNextSymbolicStep({
      kb: cycKb,
      workingMemory: wm,
      inferenceState: cycInf,
      goal: { id: "cyc", kind: "achieve_facts", facts: [clause(atom("goal_a", lit("1")))] },
      environment: env
    });
    expect(cycDec.status).toBe("knowledge_gap");
    expect(cycDec.cycleDetected).toBe(true);
    expect(cycDec.proofTree.runnerUps.some((ru) => ru.reason === "cycle_detected")).toBe(true);
  });

  it("executes for_each drill-down + return in runSymbolicFluxNode without short_cycle_detected while still blocking real cycles", async () => {
    const env = createNeutralEnv();
    const rules: KnowledgePack["rules"] = [
      makeTrans(
        "l2.trans.read-source",
        [clause(atom("active_goal_kind", lit("extract_data"))), clause(atom("offers_action", v("list", "nodeId"), lit("read_list")))],
        "read_list",
        v("list", "nodeId"),
        "read_only"
      ),
      makeTrans(
        "l2.trans.open-item",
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
        "l2.trans.go-back",
        [
          clause(atom("active_goal_kind", lit("for_each"))),
          clause(atom("phrase_concept", v("ctrl", "nodeId"), lit("previous_batch"), lit("neutral"))),
          clause(atom("offers_action", v("ctrl", "nodeId"), lit("activate")))
        ],
        "activate",
        v("ctrl", "nodeId"),
        "read_only"
      )
    ];
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, makePack(rules)], env);

    const indexView: EnvironmentView = {
      settled: true,
      context: { screen: "index" },
      nodes: [
        { ref: "src-list", attributes: { role: "grid", label: "Methods" }, actions: ["read_list"] },
        { ref: "item-alpha", attributes: { role: "item", itemId: "alpha", label: "Alpha Method" }, actions: ["activate"] },
        { ref: "item-beta", attributes: { role: "item", itemId: "beta", label: "Beta Method" }, actions: ["activate"] }
      ]
    };
    const makeDetailView = (id: string, title: string): EnvironmentView => ({
      settled: true,
      context: { screen: `detail_${id}` },
      nodes: [
        { ref: `detail-card-${id}`, attributes: { role: "grid", label: title }, actions: ["read_list"] },
        { ref: "back-btn", attributes: { role: "control", label: "Back" }, actions: ["activate"] }
      ]
    });

    let activeView = indexView;
    let activeItem = "";
    const trace: string[] = [];

    const outcome = await runSymbolicFluxNode({
      environment: env,
      kb,
      options: { reasoner: "symbolic", offlineEngine: false, teacherOnGap: "off" },
      goal: {
        id: "drill-top-2",
        kind: "for_each",
        source: { id: "src-methods", kind: "extract_data", fields: ["id", "label"] },
        limit: 2,
        itemGoal: { id: "item-detail", kind: "extract_data", fields: ["id", "summary"] },
        returnToSource: true
      },
      getView: () => activeView,
      dispatch: (req) => {
        trace.push(`${req.action}:${String(req.targetRef ?? "")}`);
        if (req.targetRef === "src-list") {
          return {
            ok: true,
            view: indexView,
            data: {
              rows: [
                { id: "alpha", label: "Alpha Method" },
                { id: "beta", label: "Beta Method" },
                { id: "gamma", label: "Gamma Method" }
              ],
              coverage: { complete: true, more: false }
            }
          };
        }
        if (req.targetRef === "item-alpha") {
          activeItem = "alpha";
          activeView = makeDetailView("alpha", "Alpha Detail");
          return { ok: true, view: activeView };
        }
        if (req.targetRef === "item-beta") {
          activeItem = "beta";
          activeView = makeDetailView("beta", "Beta Detail");
          return { ok: true, view: activeView };
        }
        if (req.targetRef?.startsWith("detail-card-")) {
          // Include a different `id` to verify sourceDataEndIndex prevents polluting sourceItems.
          const data: JsonObject = { rows: [{ id: `detail-${activeItem}`, summary: `Summary for ${activeItem}` }], coverage: { complete: true, more: false } };
          return { ok: true, view: activeView, data };
        }
        if (req.targetRef === "back-btn") {
          activeView = indexView;
          return { ok: true, view: activeView };
        }
        return { ok: false, error: `Unknown target ${String(req.targetRef)}` };
      }
    });

    expect(outcome.status).toBe("achieved");
    expect(outcome.endingCode).toBe("achieved");
    expect(trace).toEqual([
      "read_list:src-list",
      "activate:item-alpha",
      "read_list:detail-card-alpha",
      "activate:back-btn",
      "activate:item-beta",
      "read_list:detail-card-beta",
      "activate:back-btn"
    ]);

    // Verify repeatGuard allows revisit after visitedItemIds grows, yet blocks true short cycles.
    const guard = createSymbolicRepeatGuard();
    guard.record({ stepIndex: 0, action: "activate", targetNodeId: "n_shared", params: {}, beforeStateSignature: "sig_idx", afterStateSignature: "sig_d1", visitedItemIds: new Set() });
    expect(guard.check({ environment: env, action: "activate", targetNodeId: "n_shared", params: {}, stateSignature: "sig_idx", visitedItemIds: new Set(["alpha"]) })).toEqual({ allowed: true });
    const blocked = guard.check({ environment: env, action: "activate", targetNodeId: "n_shared", params: {}, stateSignature: "sig_idx", visitedItemIds: new Set() });
    expect(blocked.allowed).toBe(false);
    if (!blocked.allowed) expect(blocked.code).toBe("short_cycle_detected");
  });

  it("ranks safe probes by goal relevance and never dispatches node-targeted `read` without targetNodeId", async () => {
    const env = createNeutralEnv();
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, makePack([])], env);

    // Direct P1 regression: `read` accepts `{}` in Zod (optional target), yet targets nodes!
    expect(isSafeExplorableCall({ environment: env, actionName: "read" })).toBe(false);

    const view: EnvironmentView = {
      settled: true,
      context: { screen: "home" },
      nodes: [
        { ref: "aaa-footer-1", attributes: { role: "control", label: "Terms" }, actions: ["activate"] },
        { ref: "aaa-footer-2", attributes: { role: "control", label: "About" }, actions: ["activate"] },
        { ref: "zzz-show-feed", attributes: { role: "nav", label: "Show Feed" }, actions: ["activate"] }
      ]
    };
    const wm = ingest(env, kb, view, 0);
    const goal: GoalSpec = {
      id: "open-show-feed",
      kind: "achieve_facts",
      facts: [clause(atom("view_context", lit("section"), lit("show")))],
      inputBindings: { targetSection: "Show Feed" }
    };
    const probe = selectSafeProbeCandidate({
      environment: env,
      workingMemory: wm,
      triedProbeKeys: new Set(),
      knowledgeBase: kb,
      goal
    });
    expect(probe).toBeDefined();
    expect(probe?.targetNodeId).toBeDefined();
    expect(wm.resolveRef(probe!.targetNodeId!)).toBe("zzz-show-feed");

    // End-to-end inside runSymbolicFluxNode: safe_probe MUST carry targetNodeId and pick the goal-matching node!
    const dispatched: { action: string; target?: JsonValue }[] = [];
    const runResult = await runSymbolicFluxNode({
      environment: env,
      kb,
      goal,
      options: { reasoner: "symbolic", offlineEngine: false, teacherOnGap: "off" },
      getView: () => view,
      dispatch: (req) => {
        dispatched.push({
          action: req.action,
          ...(req.targetRef !== undefined ? { target: req.targetRef } : {})
        });
        return { ok: true, view: { settled: true, context: { section: "show" }, nodes: [] } };
      }
    });
    expect(runResult.status).toBe("achieved");
    expect(dispatched).toEqual([{ action: "read", target: "zzz-show-feed" }]);

    // Pre-dispatch guard in driver.ts refuses a targetless node-targeted action returned by decideStep.
    const refused = await runSymbolicFluxNode({
      environment: env,
      kb,
      goal,
      options: { reasoner: "symbolic", offlineEngine: false, teacherOnGap: "off" },
      getView: () => view,
      decideStep: (stepInput) => ({
        status: "act",
        goalEvaluation: { truth: "unknown", details: "forced" },
        action: { action: "read", params: {}, safety: "read_only", requiresPermission: false, actionKey: "read::::{}" },
        proofTree: { id: "p0", snapshotId: stepInput.workingMemory.snapshotId, modelDigest: kb.modelDigest, stepIndex: 0, decidedAtMs: 0, goalId: "open-show-feed", derivation: [], runnerUps: [] }
      }),
      dispatch: () => { throw new Error("Must never dispatch targetless read!"); }
    });
    expect(refused.status).toBe("failed");
    expect(refused.endingCode).toBe("target_ref_unresolved");
  });

  it("produces identical WSD + WS-1 metric observations in driver.ts and session.ts", async () => {
    const env = createNeutralEnv();
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, makePack([])], env);
    const view: EnvironmentView = {
      settled: true,
      context: { screen: "metrics" },
      nodes: [{ ref: "row-1", attributes: { role: "control", label: "Submit", metricText: "234 comments 12.4k 3d 4h" }, actions: ["activate"] }]
    };

    const sessionRes = runSymbolicBenchmarkLoop({
      environment: env,
      kb,
      goal: { id: "never", kind: "achieve_facts", facts: [clause(atom("never_done", lit(true)))] },
      world: { currentView: () => view, perform: () => ({ ok: false }) }
    });
    let driverObservations: readonly string[] = [];
    await runSymbolicFluxNode({
      environment: env,
      kb,
      options: { reasoner: "symbolic", offlineEngine: false, teacherOnGap: "off" },
      goal: { id: "never", kind: "achieve_facts", facts: [clause(atom("never_done", lit(true)))] },
      getView: () => view,
      decideStep: (stepInput) => {
        driverObservations = stepInput.workingMemory.observations.map((o) => `${o.predicate}:${JSON.stringify(o.args)}`).sort();
        return {
          status: "achieved",
          goalEvaluation: { truth: "true", details: "inspect" },
          proofTree: { id: "p0", snapshotId: stepInput.workingMemory.snapshotId, modelDigest: kb.modelDigest, stepIndex: 0, decidedAtMs: 0, goalId: "never", derivation: [], runnerUps: [] }
        };
      },
      dispatch: () => ({ ok: false })
    });

    const sessionObservations = sessionRes.steps[0]!.workingMemory.observations
      .map((o) => `${o.predicate}:${JSON.stringify(o.args)}`)
      .sort();
    expect(driverObservations).toEqual(sessionObservations);
    expect(driverObservations.some((o) => o.startsWith("parsed_metric:"))).toBe(true);
    expect(driverObservations.some((o) => o.startsWith("parsed_abbreviated_number:"))).toBe(true);
    expect(driverObservations.some((o) => o.startsWith("parsed_duration:"))).toBe(true);
  });
});
