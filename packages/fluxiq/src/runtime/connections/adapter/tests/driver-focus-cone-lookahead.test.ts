import { describe, expect, it, vi } from "vitest";
import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
import type {
  ActionSafetyLevel, ConditionClause, FactAtom, FactTerm, GoalSpec,
  KnowledgePack, KnowledgePackDigestInput, TransitionExpectation, TransitionRule
} from "@fluxiq/contracts/connections";
import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { ingestEnvironmentView, pruneViewToFocusCone } from "../../working-memory/index.ts";
import { runStratifiedInference } from "../../inference/index.ts";
import { createFactIndex } from "../../inference/index.ts";
import { planSymbolicLookahead } from "../../planner/lookahead/index.ts";
import { runSymbolicFluxNode } from "../index.ts";
import type { SymbolicFluxNodeTraceRecording } from "../index.ts";

const lit = (value: string | number | boolean | null): FactTerm => ({ kind: "literal", value });
const v = (name: string): FactTerm => ({ kind: "variable", name });
const atom = (predicate: string, ...args: FactTerm[]): FactAtom => ({ predicate, args });
const clause = (factAtom: FactAtom): ConditionClause => ({ atom: factAtom });

function makeRule(params: {
  readonly id: string;
  readonly when: readonly ConditionClause[];
  readonly action: string;
  readonly target?: FactTerm;
  readonly expect: readonly TransitionExpectation[];
  readonly safety: ActionSafetyLevel;
  readonly supportCount?: number;
}): TransitionRule {
  return {
    kind: "transition",
    id: params.id,
    name: params.id,
    layer: "l2_environment",
    evidenceGrade: "validated",
    provenance: {
      supportCount: params.supportCount ?? 5,
      distinctContextCount: 3,
      logicalCounterexampleCount: 0,
      environmentFaultCount: 0,
      specificity: params.when.length,
      recencyMs: 1_000,
      linguisticMatchStrength: 1,
      supportIds: ["driver-fc-la-test"],
      logicalCounterexampleIds: [],
      source: "driver-fc-la-test"
    },
    when: [...params.when],
    do: { action: params.action, ...(params.target !== undefined ? { target: params.target } : {}) },
    expect: [...params.expect],
    safety: params.safety,
    enabled: true
  };
}

function buildTestKb(env: ReturnType<typeof createWorkspaceEnv>, id: string, rules: readonly TransitionRule[]) {
  const payload: KnowledgePackDigestInput = {
    schemaVersion: "1.0.0",
    id,
    version: "0.1.0",
    name: id,
    layer: "l2_environment",
    dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id],
    facts: [],
    lexicon: [],
    rules: [...rules]
  };
  const pack: KnowledgePack = { ...payload, digest: computeKnowledgePackDigest(payload) };
  return compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, pack], env);
}

function createWorkspaceEnv() {
  return defineEnvironment({
    id: "workspace-fc-la-test",
    title: "Workspace Focus-Cone and Lookahead Test Env",
    runtime: "neutral",
    attributes: {
      role: { weight: 3, compare: "exact" },
      code: { weight: 4, compare: "exact" },
      label: { weight: 4, compare: "text" },
      marker: { weight: 2, compare: "exact" },
      status: { state: true }
    },
    identity: { idFrom: ["code"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
    actions: {
      activate: {
        description: "Reversible control activation.",
        params: z.object({ target: environmentNodeId() }),
        returns: "view",
        explorable: true
      },
      commit_permanent: {
        description: "Irreversible commit action.",
        params: z.object({ target: environmentNodeId() }),
        returns: "view",
        lasting: "change"
      }
    },
    guidance: { instructions: "Operate workspace controls deterministically." },
    words: { view: "workspace", node: "item" }
  });
}

function collectRefs(nodes: readonly EnvironmentNode[]): Set<string> {
  const out = new Set<string>();
  const stack: EnvironmentNode[] = [...nodes];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    out.add(cur.ref);
    if (cur.children !== undefined) {
      for (const child of cur.children) stack.push(child);
    }
  }
  return out;
}

function makeLargeView(totalItems: number, stage: string, specialNode: { readonly index: number; readonly node: EnvironmentNode }, extraTopNodes: readonly EnvironmentNode[] = []): EnvironmentView {
  const items: EnvironmentNode[] = [];
  for (let i = 0; i < totalItems; i += 1) {
    if (i === specialNode.index) {
      items.push(specialNode.node);
    } else {
      items.push({
        ref: `ref_noise_${String(i)}`,
        attributes: { role: "item", code: `noise_${String(i)}`, label: `entry_${String(i)}` }
      });
    }
  }
  return {
    settled: true,
    context: { stage },
    nodes: [
      {
        ref: "ref_root",
        attributes: { role: "workspace", code: "root", label: "main workspace" },
        children: [
          ...extraTopNodes,
          { ref: "ref_pool", attributes: { role: "list", code: "pool", label: "records" }, children: items }
        ]
      }
    ]
  };
}

function verifyUnprunedRecordingContinuity(env: ReturnType<typeof createWorkspaceEnv>, recordings: readonly SymbolicFluxNodeTraceRecording[], expectedTotalNodes: number): void {
  expect(recordings.length).toBeGreaterThan(0);
  for (let i = 0; i < recordings.length; i += 1) {
    const rec = recordings[i]!;
    expect(collectRefs(rec.beforeView.nodes).size).toBe(expectedTotalNodes);
    expect(collectRefs(rec.afterView.nodes).size).toBe(expectedTotalNodes);
    const reBefore = ingestEnvironmentView({ environment: env, view: rec.beforeView, lexicon: [], viewSequence: i, observedAtMs: rec.recordedAtMs });
    const reAfter = ingestEnvironmentView({ environment: env, view: rec.afterView, previous: reBefore, lexicon: [], viewSequence: i + 1, observedAtMs: rec.recordedAtMs + 1 });
    expect(rec.beforeStateSignature).toBe(reBefore.stateSignature);
    expect(rec.afterStateSignature).toBe(reAfter.stateSignature);
    if (i > 0) {
      expect(rec.beforeStateSignature).toBe(recordings[i - 1]!.afterStateSignature);
    }
  }
}

describe("driver focus-cone pruning and symbolic lookahead wiring", () => {
  it("prunes a 2,000-node view, achieves a 2-step goal, and keeps unpruned continuous recordings", async () => {
    const env = createWorkspaceEnv();
    const kb = buildTestKb(env, "fluxiq.test.fc.two-step", [
      makeRule({
        id: "r_open_panel",
        when: [
          clause(atom("context_matches", lit("stage"), lit("start"))),
          clause(atom("node_attr", v("N"), lit("marker"), lit("open_alpha"))),
          clause(atom("offers_action", v("N"), lit("activate")))
        ],
        action: "activate",
        target: v("N"),
        expect: [{ kind: "context_changed", field: "stage", expectedValue: lit("ready") }],
        safety: "reversible"
      }),
      makeRule({
        id: "r_finish_stage",
        when: [
          clause(atom("context_matches", lit("stage"), lit("ready"))),
          clause(atom("node_attr", v("N"), lit("marker"), lit("finish_alpha"))),
          clause(atom("offers_action", v("N"), lit("activate")))
        ],
        action: "activate",
        target: v("N"),
        expect: [{ kind: "context_changed", field: "stage_complete", expectedValue: lit("yes") }],
        safety: "reversible"
      })
    ]);
    const goal: GoalSpec = {
      id: "goal_complete_alpha",
      kind: "achieve_facts",
      facts: [clause(atom("context_matches", lit("stage_complete"), lit("yes")))]
    };

    const view0 = makeLargeView(
      1_998,
      "start",
      {
        index: 950,
        node: { ref: "ref_alpha_step1", attributes: { role: "control", code: "alpha_1", label: "complete alpha step one", marker: "open_alpha" }, actions: ["activate"] }
      }
    );
    const view1 = makeLargeView(
      1_998,
      "ready",
      {
        index: 951,
        node: { ref: "ref_alpha_step2", attributes: { role: "control", code: "alpha_2", label: "complete alpha step two", marker: "finish_alpha" }, actions: ["activate"] }
      }
    );
    const view2: EnvironmentView = {
      ...makeLargeView(
        1_998,
        "complete",
        {
          index: 951,
          node: { ref: "ref_alpha_done", attributes: { role: "status", code: "alpha_done", label: "complete alpha done" } }
        }
      ),
      context: { stage: "complete", stage_complete: "yes" }
    };

    const preview = pruneViewToFocusCone(view0, { goal });
    expect(preview.mask.pruned).toBe(true);
    expect(preview.mask.retainedNodeCount).toBeLessThan(400);

    let current = view0;
    const dispatchedRefs: string[] = [];
    const verifyOffline = vi.fn((recs: readonly SymbolicFluxNodeTraceRecording[]) => ({
      ok: true,
      checkedSteps: recs.length
    }));
    const outcome = await runSymbolicFluxNode({
      environment: env,
      kb,
      goal,
      getView: () => current,
      dispatch: (req) => {
        dispatchedRefs.push(req.targetRef ?? "");
        current = req.targetRef === "ref_alpha_step1" ? view1 : view2;
        return { ok: true, view: current };
      },
      verifyOffline
    });

    expect(outcome.status, `${outcome.endingCode}: ${outcome.reason ?? ""}`).toBe("achieved");
    expect(outcome.llmCalls).toBe(0);
    expect(outcome.reasoningDecisions).toBe(3);
    expect(dispatchedRefs).toEqual(["ref_alpha_step1", "ref_alpha_step2"]);
    expect(verifyOffline).toHaveBeenCalledTimes(1);
    expect(outcome.recordings).toHaveLength(2);
    verifyUnprunedRecordingContinuity(env, outcome.recordings, 2_000);
  });

  it("automatically widens to the full view on knowledge_gap when target sits in a pruned subtree", async () => {
    const env = createWorkspaceEnv();
    const kb = buildTestKb(env, "fluxiq.test.fc.widen", [
      makeRule({
        id: "r_unlock_hidden",
        when: [
          clause(atom("context_matches", lit("stage"), lit("start"))),
          clause(atom("node_attr", v("N"), lit("marker"), lit("hidden_latch"))),
          clause(atom("offers_action", v("N"), lit("activate")))
        ],
        action: "activate",
        target: v("N"),
        expect: [{ kind: "context_changed", field: "unlocked", expectedValue: lit("yes") }],
        safety: "reversible"
      })
    ]);
    const goal: GoalSpec = {
      id: "goal_unlock_omega",
      kind: "achieve_facts",
      facts: [clause(atom("context_matches", lit("unlocked"), lit("yes")))]
    };

    const hiddenTarget: EnvironmentNode = {
      ref: "ref_hidden_latch",
      attributes: { role: "item", code: "slot_1000", label: "slot 1000", marker: "hidden_latch" },
      actions: ["activate"]
    };
    const view0: EnvironmentView = { ...makeLargeView(1_998, "start", { index: 1_000, node: hiddenTarget }), context: { stage: "start" } };
    const view1: EnvironmentView = { ...makeLargeView(1_998, "done", { index: 1_000, node: { ref: "ref_hidden_latch", attributes: { role: "item", code: "slot_1000", label: "slot 1000", status: "released" } } }), context: { stage: "done", unlocked: "yes" } };

    // Confirm the hidden target is genuinely excluded by the initial focus cone.
    const prunedPreview = pruneViewToFocusCone(view0, { goal });
    expect(prunedPreview.mask.pruned).toBe(true);
    expect(collectRefs(prunedPreview.view.nodes).has("ref_hidden_latch")).toBe(false);

    let current = view0;
    const dispatchedRefs: string[] = [];
    const outcome = await runSymbolicFluxNode({
      environment: env,
      kb,
      goal,
      getView: () => current,
      dispatch: (req) => {
        dispatchedRefs.push(req.targetRef ?? "");
        current = view1;
        return { ok: true, view: current };
      },
      verifyOffline: (recs) => ({ ok: true, checkedSteps: recs.length })
    });

    expect(outcome.status, `${outcome.endingCode}: ${outcome.reason ?? ""}`).toBe("achieved");
    expect(outcome.llmCalls).toBe(0);
    // Step 0 saw knowledge_gap on the pruned view, widened in the same step, dispatched the hidden target, then achieved at step 1.
    expect(outcome.reasoningDecisions).toBe(3);
    expect(dispatchedRefs).toEqual(["ref_hidden_latch"]);
    expect(outcome.recordings).toHaveLength(1);
    verifyUnprunedRecordingContinuity(env, outcome.recordings, 2_000);
  });

  it("uses 2-hop symbolic lookahead to choose a prerequisite action over a higher-scoring dead-end decoy", async () => {
    const env = createWorkspaceEnv();
    const kb = buildTestKb(env, "fluxiq.test.lookahead.two-hop", [
      makeRule({
        id: "r_decoy_dead_end",
        when: [
          clause(atom("context_matches", lit("phase"), lit("init"))),
          clause(atom("node_attr", v("N"), lit("marker"), lit("decoy"))),
          clause(atom("offers_action", v("N"), lit("activate")))
        ],
        action: "activate",
        target: v("N"),
        expect: [{ kind: "context_changed", field: "stage", expectedValue: lit("side_track") }],
        safety: "reversible",
        supportCount: 50
      }),
      makeRule({
        id: "r_prereq_arm",
        when: [
          clause(atom("context_matches", lit("phase"), lit("init"))),
          clause(atom("node_attr", v("N"), lit("marker"), lit("prereq"))),
          clause(atom("offers_action", v("N"), lit("activate")))
        ],
        action: "activate",
        target: v("N"),
        expect: [{ kind: "context_changed", field: "phase", expectedValue: lit("armed") }],
        safety: "reversible",
        supportCount: 2
      }),
      makeRule({
        id: "r_finish_armed",
        when: [
          clause(atom("context_matches", lit("phase"), lit("armed"))),
          clause(atom("node_attr", v("N"), lit("marker"), lit("finish"))),
          clause(atom("offers_action", v("N"), lit("activate")))
        ],
        action: "activate",
        target: v("N"),
        expect: [{ kind: "context_changed", field: "goal_done", expectedValue: lit("yes") }],
        safety: "reversible",
        supportCount: 5
      })
    ]);
    const goal: GoalSpec = {
      id: "goal_phase_done",
      kind: "achieve_facts",
      facts: [clause(atom("context_matches", lit("goal_done"), lit("yes")))]
    };

    const baseNodes: EnvironmentNode[] = [
      { ref: "ref_decoy", attributes: { role: "control", code: "c_decoy", label: "sidetrack", marker: "decoy" }, actions: ["activate"] },
      { ref: "ref_prereq", attributes: { role: "control", code: "c_prereq", label: "prepare", marker: "prereq" }, actions: ["activate"] },
      { ref: "ref_finish", attributes: { role: "control", code: "c_finish", label: "complete", marker: "finish" }, actions: ["activate"] }
    ];
    let current: EnvironmentView = { settled: true, context: { phase: "init", stage: "idle" }, nodes: baseNodes };
    // Warm V8 JIT once for planSymbolicLookahead: a cold first call spends ~5ms in JIT, exceeding the 3ms budget at depth 1.
    const warmWm = ingestEnvironmentView({ environment: env, view: current, lexicon: [], viewSequence: 0, observedAtMs: 0 });
    const warmInf = runStratifiedInference({ kb, workingMemory: warmWm });
    const warmDecoy = [...warmWm.nodes.values()].find((n) => n.attributes.marker === "decoy")!.nodeId;
    const warmPrereq = [...warmWm.nodes.values()].find((n) => n.attributes.marker === "prereq")!.nodeId;
    planSymbolicLookahead({
      factIndex: createFactIndex(kb, warmWm, warmInf.extraFacts, warmInf.derivedFactsByPredicate),
      goal,
      candidates: [
        { rule: kb.rulesById.get("r_decoy_dead_end") as TransitionRule, bindings: { N: { kind: "nodeId", nodeId: warmDecoy } }, actionKey: `activate::${warmDecoy}::{}`, baseScore: 100, targetNodeId: warmDecoy, safety: "reversible" },
        { rule: kb.rulesById.get("r_prereq_arm") as TransitionRule, bindings: { N: { kind: "nodeId", nodeId: warmPrereq } }, actionKey: `activate::${warmPrereq}::{}`, baseScore: 80, targetNodeId: warmPrereq, safety: "reversible" }
      ],
      derivedFactsByPredicate: warmInf.derivedFactsByPredicate, environment: env, enableInfoGainBonus: false,
      budget: { maxDepth: 3, maxExpansions: 32, timeBudgetMs: 3 }
    });
    const dispatchedRefs: string[] = [];

    const outcome = await runSymbolicFluxNode({
      environment: env,
      kb,
      goal,
      getView: () => current,
      dispatch: (req) => {
        dispatchedRefs.push(req.targetRef ?? "");
        if (req.targetRef === "ref_prereq") {
          current = { settled: true, context: { phase: "armed", stage: "idle" }, nodes: baseNodes };
        } else if (req.targetRef === "ref_finish") {
          current = { settled: true, context: { phase: "done", stage: "idle", goal_done: "yes" }, nodes: baseNodes };
        } else {
          current = { settled: true, context: { phase: "init", stage: "side_track" }, nodes: baseNodes };
        }
        return { ok: true, view: current };
      },
      verifyOffline: (recs) => ({ ok: true, checkedSteps: recs.length })
    });

    expect(outcome.status, `${outcome.endingCode}: ${outcome.reason ?? ""}`).toBe("achieved");
    expect(outcome.llmCalls).toBe(0);
    expect(outcome.proofTrees[0]?.winner?.ruleId).toBe("r_prereq_arm");
    expect(dispatchedRefs).toEqual(["ref_prereq", "ref_finish"]);
  });

  it("keeps lasting safety fail-closed when lookahead compares a safe 2-hop path against an unauthorized lasting action", async () => {
    const env = createWorkspaceEnv();
    const kb = buildTestKb(env, "fluxiq.test.lookahead.lasting-safety", [
      makeRule({
        id: "r_lasting_shortcut",
        when: [
          clause(atom("context_matches", lit("phase"), lit("init"))),
          clause(atom("node_attr", v("N"), lit("marker"), lit("permanent"))),
          clause(atom("offers_action", v("N"), lit("commit_permanent")))
        ],
        action: "commit_permanent",
        target: v("N"),
        expect: [{ kind: "context_changed", field: "goal_done", expectedValue: lit("yes") }],
        safety: "lasting",
        supportCount: 50
      }),
      makeRule({
        id: "r_safe_decoy",
        when: [
          clause(atom("context_matches", lit("phase"), lit("init"))),
          clause(atom("node_attr", v("N"), lit("marker"), lit("safe_decoy"))),
          clause(atom("offers_action", v("N"), lit("activate")))
        ],
        action: "activate",
        target: v("N"),
        expect: [{ kind: "context_changed", field: "stage", expectedValue: lit("side_track") }],
        safety: "reversible",
        supportCount: 15
      }),
      makeRule({
        id: "r_safe_prereq",
        when: [
          clause(atom("context_matches", lit("phase"), lit("init"))),
          clause(atom("node_attr", v("N"), lit("marker"), lit("safe_prereq"))),
          clause(atom("offers_action", v("N"), lit("activate")))
        ],
        action: "activate",
        target: v("N"),
        expect: [{ kind: "context_changed", field: "phase", expectedValue: lit("armed") }],
        safety: "reversible",
        supportCount: 2
      }),
      makeRule({
        id: "r_safe_finish",
        when: [
          clause(atom("context_matches", lit("phase"), lit("armed"))),
          clause(atom("node_attr", v("N"), lit("marker"), lit("safe_finish"))),
          clause(atom("offers_action", v("N"), lit("activate")))
        ],
        action: "activate",
        target: v("N"),
        expect: [{ kind: "context_changed", field: "goal_done", expectedValue: lit("yes") }],
        safety: "reversible",
        supportCount: 5
      })
    ]);
    const goal: GoalSpec = {
      id: "goal_safe_done",
      kind: "achieve_facts",
      facts: [clause(atom("context_matches", lit("goal_done"), lit("yes")))]
    };

    const baseNodes: EnvironmentNode[] = [
      { ref: "ref_perm", attributes: { role: "control", code: "c_perm", label: "permanent", marker: "permanent" }, actions: ["commit_permanent"] },
      { ref: "ref_safe_decoy", attributes: { role: "control", code: "c_dec", label: "sidetrack", marker: "safe_decoy" }, actions: ["activate"] },
      { ref: "ref_safe_1", attributes: { role: "control", code: "c_s1", label: "safe step one", marker: "safe_prereq" }, actions: ["activate"] },
      { ref: "ref_safe_2", attributes: { role: "control", code: "c_s2", label: "safe step two", marker: "safe_finish" }, actions: ["activate"] }
    ];
    let current: EnvironmentView = { settled: true, context: { phase: "init" }, nodes: baseNodes };
    const dispatchedRefs: string[] = [];
    const onLastingPermission = vi.fn(() => ({ allowed: false, reason: "must not be requested" }));

    const outcome = await runSymbolicFluxNode({
      environment: env,
      kb,
      goal,
      getView: () => current,
      dispatch: (req) => {
        dispatchedRefs.push(req.targetRef ?? "");
        current = req.targetRef === "ref_safe_1"
          ? { settled: true, context: { phase: "armed" }, nodes: baseNodes }
          : { settled: true, context: { phase: "done", goal_done: "yes" }, nodes: baseNodes };
        return { ok: true, view: current };
      },
      onLastingPermission,
      verifyOffline: (recs) => ({ ok: true, checkedSteps: recs.length })
    });

    expect(outcome.status, `${outcome.endingCode}: ${outcome.reason ?? ""}`).toBe("achieved");
    expect(onLastingPermission).not.toHaveBeenCalled();
    expect(outcome.proofTrees[0]?.winner?.ruleId).toBe("r_safe_prereq");
    expect(dispatchedRefs).toEqual(["ref_safe_1", "ref_safe_2"]);
  });
});
