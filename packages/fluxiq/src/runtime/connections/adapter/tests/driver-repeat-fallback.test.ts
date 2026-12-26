import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
import type {
  ActionSafetyLevel, ConditionClause, ConnectionRule, FactAtom, FactTerm, GoalSpec,
  KnowledgePack, KnowledgePackDigestInput, RuleProvenance, TransitionRule
} from "@fluxiq/contracts/connections";
import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { parseFluxNodeSpec } from "@fluxiq/contracts/fluxnode";
import { createFxkmBuilder } from "@fluxiq/fxkm";
import { encodeRuleForFxkm, openLayeredModelDatabase } from "../../../../framework/persistence/automation/connections/model-db/index.ts";
import { createFluxNodeSymbolicHost } from "../../../../framework/automation-service/service/fluxnode/symbolic/index.ts";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { runStratifiedInference } from "../../inference/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { buildActionKey, decideNextSymbolicStep } from "../../planner/index.ts";
import { ingestEnvironmentView, pruneViewToFocusCone } from "../../working-memory/index.ts";
import { createSymbolicRepeatGuard, runSymbolicFluxNode } from "../index.ts";

const lit = (value: string | number | boolean | null): FactTerm => ({ kind: "literal", value });
const v = (name: string, valueType?: string): FactTerm =>
  valueType !== undefined ? { kind: "variable", name, valueType } : { kind: "variable", name };
const atom = (predicate: string, ...args: FactTerm[]): FactAtom => ({ predicate, args });
const clause = (factAtom: FactAtom): ConditionClause => ({ atom: factAtom });

const BASE_PROVENANCE: RuleProvenance = {
  supportCount: 10, distinctContextCount: 4, logicalCounterexampleCount: 0, environmentFaultCount: 0,
  specificity: 3, recencyMs: 1_000, linguisticMatchStrength: 1,
  supportIds: ["repeat-fallback-test"], logicalCounterexampleIds: [], source: "repeat-fallback-test"
};

function makeRule(params: {
  readonly id: string;
  readonly when: readonly ConditionClause[];
  readonly action: string;
  readonly target: FactTerm;
  readonly safety?: ActionSafetyLevel;
  readonly supportCount?: number;
}): TransitionRule {
  return {
    kind: "transition", id: params.id, name: params.id, layer: "l2_environment", evidenceGrade: "validated",
    provenance: { ...BASE_PROVENANCE, supportCount: params.supportCount ?? 10, specificity: params.when.length },
    when: [...params.when],
    do: { action: params.action, target: params.target },
    expect: [],
    safety: params.safety ?? "reversible",
    enabled: true
  };
}

function buildKb(env: ReturnType<typeof createEnv>, id: string, rules: readonly TransitionRule[]) {
  const payload: KnowledgePackDigestInput = {
    schemaVersion: "1.0.0", id, version: "0.1.0", name: id,
    layer: "l2_environment", dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id],
    facts: [], lexicon: [], rules: [...rules]
  };
  const pack: KnowledgePack = { ...payload, digest: computeKnowledgePackDigest(payload) };
  return compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, pack], env);
}

function createEnv(options?: { readonly explorableActivate?: boolean; readonly explorableInspect?: boolean }) {
  return defineEnvironment({
    id: "repeat-fallback-env",
    title: "Repeat Fallback Test Environment",
    runtime: "neutral",
    attributes: {
      role: { weight: 3, compare: "exact" },
      code: { weight: 4, compare: "exact" },
      label: { weight: 4, compare: "text" },
      marker: { weight: 2, compare: "exact" }
    },
    identity: { idFrom: ["code"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
    actions: {
      activate: {
        description: "Reversible control activation.",
        params: z.object({ target: environmentNodeId() }),
        returns: "view",
        explorable: options?.explorableActivate ?? false
      },
      inspect: {
        description: "Read-only inspection probe.",
        params: z.object({ target: environmentNodeId() }),
        returns: "data",
        explorable: options?.explorableInspect ?? false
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

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
});

describe("repeat-guard candidate fallback", () => {
  it("suppresses a repeat-blocked winning rule on unchanged state and selects the next-best rule without crashing", async () => {
    const env = createEnv();
    const kb = buildKb(env, "fluxiq.test.repeat.rule-b", [
      makeRule({
        id: "r_rule_a",
        when: [
          clause(atom("node_attr", v("N"), lit("marker"), lit("alpha"))),
          clause(atom("offers_action", v("N"), lit("activate")))
        ],
        action: "activate", target: v("N"), supportCount: 50
      }),
      makeRule({
        id: "r_rule_b",
        when: [
          clause(atom("node_attr", v("N"), lit("marker"), lit("beta"))),
          clause(atom("offers_action", v("N"), lit("activate")))
        ],
        action: "activate", target: v("N"), supportCount: 10
      })
    ]);
    const goal: GoalSpec = {
      id: "goal_done", kind: "achieve_facts",
      facts: [clause(atom("context_matches", lit("stage_done"), lit("yes")))]
    };
    const baseNodes: EnvironmentNode[] = [
      { ref: "ref_alpha", attributes: { role: "control", code: "alpha", label: "Primary", marker: "alpha" }, actions: ["activate"] },
      { ref: "ref_beta", attributes: { role: "control", code: "beta", label: "Secondary", marker: "beta" }, actions: ["activate"] }
    ];
    let current: EnvironmentView = { settled: true, context: { stage: "start" }, nodes: baseNodes };
    const dispatchedRefs: string[] = [];

    const outcome = await runSymbolicFluxNode({
      environment: env, kb, goal,
      getView: () => current,
      dispatch: (req) => {
        dispatchedRefs.push(req.targetRef ?? "");
        if (req.targetRef === "ref_beta") {
          current = { settled: true, context: { stage: "done", stage_done: "yes" }, nodes: baseNodes };
        }
        return { ok: true, view: current };
      },
      // Simulate a planner ignoring history so repeatGuard refuses r_rule_a on step 1 and fallback suppresses it.
      decideStep: (stepInput) => decideNextSymbolicStep({ ...stepInput, history: [] }),
      verifyOffline: (recs) => ({ ok: true, checkedSteps: recs.length })
    });

    expect(outcome.status, `${outcome.endingCode}: ${outcome.reason ?? ""}`).toBe("achieved");
    expect(dispatchedRefs).toEqual(["ref_alpha", "ref_beta"]);
    expect(outcome.proofTrees[1]?.winner?.ruleId).toBe("r_rule_b");
  });

  it("suppresses the shared actionKey across distinct rules targeting the same action and node", async () => {
    const env = createEnv();
    const kb = buildKb(env, "fluxiq.test.repeat.shared-action-key", [
      makeRule({
        id: "r_alpha_first",
        when: [
          clause(atom("node_attr", v("N"), lit("marker"), lit("alpha"))),
          clause(atom("offers_action", v("N"), lit("activate")))
        ],
        action: "activate", target: v("N"), supportCount: 50
      }),
      makeRule({
        id: "r_alpha_duplicate",
        when: [
          clause(atom("node_attr", v("N"), lit("marker"), lit("alpha"))),
          clause(atom("offers_action", v("N"), lit("activate")))
        ],
        action: "activate", target: v("N"), supportCount: 30
      }),
      makeRule({
        id: "r_gamma_fallback",
        when: [
          clause(atom("node_attr", v("N"), lit("marker"), lit("gamma"))),
          clause(atom("offers_action", v("N"), lit("activate")))
        ],
        action: "activate", target: v("N"), supportCount: 5
      })
    ]);
    const goal: GoalSpec = {
      id: "goal_done", kind: "achieve_facts",
      facts: [clause(atom("context_matches", lit("stage_done"), lit("yes")))]
    };
    const baseNodes: EnvironmentNode[] = [
      { ref: "ref_alpha", attributes: { role: "control", code: "alpha", label: "Alpha", marker: "alpha" }, actions: ["activate"] },
      { ref: "ref_gamma", attributes: { role: "control", code: "gamma", label: "Gamma", marker: "gamma" }, actions: ["activate"] }
    ];
    let current: EnvironmentView = { settled: true, context: { stage: "start" }, nodes: baseNodes };
    const dispatchedRefs: string[] = [];

    const outcome = await runSymbolicFluxNode({
      environment: env, kb, goal,
      getView: () => current,
      dispatch: (req) => {
        dispatchedRefs.push(req.targetRef ?? "");
        if (req.targetRef === "ref_gamma") {
          current = { settled: true, context: { stage: "done", stage_done: "yes" }, nodes: baseNodes };
        }
        return { ok: true, view: current };
      },
      decideStep: (stepInput) => decideNextSymbolicStep({ ...stepInput, history: [] }),
      verifyOffline: (recs) => ({ ok: true, checkedSteps: recs.length })
    });

    expect(outcome.status, `${outcome.endingCode}: ${outcome.reason ?? ""}`).toBe("achieved");
    expect(dispatchedRefs).toEqual(["ref_alpha", "ref_gamma"]);
    expect(outcome.proofTrees[1]?.winner?.ruleId).toBe("r_gamma_fallback");
  });

  it("breaks a short cycle (A -> B -> A) by suppressing the cycle edge and selecting an untried rule", async () => {
    const env = createEnv();
    const kb = buildKb(env, "fluxiq.test.repeat.short-cycle", [
      makeRule({
        id: "r_go_b",
        when: [
          clause(atom("context_matches", lit("stage"), lit("a"))),
          clause(atom("node_attr", v("N"), lit("marker"), lit("to_b"))),
          clause(atom("offers_action", v("N"), lit("activate")))
        ],
        action: "activate", target: v("N"), supportCount: 40
      }),
      makeRule({
        id: "r_go_c",
        when: [
          clause(atom("context_matches", lit("stage"), lit("a"))),
          clause(atom("node_attr", v("N"), lit("marker"), lit("to_c"))),
          clause(atom("offers_action", v("N"), lit("activate")))
        ],
        action: "activate", target: v("N"), supportCount: 10
      }),
      makeRule({
        id: "r_go_a",
        when: [
          clause(atom("context_matches", lit("stage"), lit("b"))),
          clause(atom("node_attr", v("N"), lit("marker"), lit("to_a"))),
          clause(atom("offers_action", v("N"), lit("activate")))
        ],
        action: "activate", target: v("N"), supportCount: 40
      })
    ]);
    const goal: GoalSpec = {
      id: "goal_stage_c", kind: "achieve_facts",
      facts: [clause(atom("context_matches", lit("reached_c"), lit("yes")))]
    };
    const nodes: EnvironmentNode[] = [
      { ref: "ref_to_b", attributes: { role: "control", code: "to_b", label: "Go B", marker: "to_b" }, actions: ["activate"] },
      { ref: "ref_to_a", attributes: { role: "control", code: "to_a", label: "Go A", marker: "to_a" }, actions: ["activate"] },
      { ref: "ref_to_c", attributes: { role: "control", code: "to_c", label: "Go C", marker: "to_c" }, actions: ["activate"] }
    ];
    let current: EnvironmentView = { settled: true, context: { stage: "a" }, nodes };
    const dispatchedRefs: string[] = [];

    const outcome = await runSymbolicFluxNode({
      environment: env, kb, goal,
      getView: () => current,
      dispatch: (req) => {
        dispatchedRefs.push(req.targetRef ?? "");
        if (req.targetRef === "ref_to_b") current = { settled: true, context: { stage: "b" }, nodes };
        else if (req.targetRef === "ref_to_a") current = { settled: true, context: { stage: "a" }, nodes };
        else if (req.targetRef === "ref_to_c") current = { settled: true, context: { stage: "c", reached_c: "yes" }, nodes };
        return { ok: true, view: current };
      },
      // Planner ignores history so step 2 tries r_go_b again -> repeatGuard returns short_cycle_detected -> fallback picks r_go_c.
      decideStep: (stepInput) => decideNextSymbolicStep({ ...stepInput, history: [] }),
      verifyOffline: (recs) => ({ ok: true, checkedSteps: recs.length })
    });

    expect(outcome.status, `${outcome.endingCode}: ${outcome.reason ?? ""}`).toBe("achieved");
    expect(dispatchedRefs).toEqual(["ref_to_b", "ref_to_a", "ref_to_c"]);
    expect(outcome.proofTrees[2]?.winner?.ruleId).toBe("r_go_c");
  });

  it("falls back to an untried safe probe when re-selection hits knowledge_gap, skipping repeat-blocked probes", async () => {
    const env = createEnv({ explorableInspect: true });
    const kb = buildKb(env, "fluxiq.test.repeat.probe-fallback", [
      makeRule({
        id: "r_only_rule",
        when: [
          clause(atom("node_attr", v("N"), lit("marker"), lit("alpha"))),
          clause(atom("offers_action", v("N"), lit("activate")))
        ],
        action: "activate", target: v("N"), supportCount: 20
      })
    ]);
    const goal: GoalSpec = {
      id: "goal_done", kind: "achieve_facts",
      facts: [clause(atom("context_matches", lit("stage_done"), lit("yes")))]
    };
    const nodes: EnvironmentNode[] = [
      { ref: "ref_alpha", attributes: { role: "control", code: "alpha", label: "Alpha", marker: "alpha" }, actions: ["activate"] },
      { ref: "ref_probe_1", attributes: { role: "list", code: "probe_1", label: "done list" }, actions: ["inspect"] },
      { ref: "ref_probe_2", attributes: { role: "list", code: "probe_2", label: "backup list" }, actions: ["inspect"] }
    ];
    let current: EnvironmentView = { settled: true, context: { stage: "start" }, nodes };
    const preWm = ingestEnvironmentView({ environment: env, view: current, lexicon: [], viewSequence: 0, observedAtMs: 0 });
    const probe1NodeId = [...preWm.nodes.values()].find((n) => n.attributes.code === "probe_1")!.nodeId;
    const guard = createSymbolicRepeatGuard();
    // Pre-record probe_1 as already executed at unchanged state so fallback must skip probe_1 and run probe_2.
    guard.record({
      stepIndex: 0, action: "inspect", targetNodeId: probe1NodeId, params: {},
      beforeStateSignature: preWm.stateSignature, afterStateSignature: preWm.stateSignature
    });
    const dispatched: Array<{ action: string; targetRef?: string }> = [];

    const outcome = await runSymbolicFluxNode({
      environment: env, kb, goal, repeatGuard: guard,
      getView: () => current,
      dispatch: (req) => {
        dispatched.push({ action: req.action, ...(req.targetRef !== undefined ? { targetRef: req.targetRef } : {}) });
        if (req.targetRef === "ref_probe_2") {
          current = { settled: true, context: { stage: "done", stage_done: "yes" }, nodes };
        }
        return { ok: true, view: current };
      },
      decideStep: (stepInput) => decideNextSymbolicStep({ ...stepInput, history: [] }),
      verifyOffline: (recs) => ({ ok: true, checkedSteps: recs.length })
    });

    expect(outcome.status, `${outcome.endingCode}: ${outcome.reason ?? ""}`).toBe("achieved");
    expect(dispatched).toEqual([
      { action: "activate", targetRef: "ref_alpha" },
      { action: "inspect", targetRef: "ref_probe_2" }
    ]);
  });

  it("fails cleanly with short_cycle_detected when no untried candidate or safe probe remains", async () => {
    const env = createEnv();
    const kb = buildKb(env, "fluxiq.test.repeat.exhausted-cycle", [
      makeRule({
        id: "r_go_b",
        when: [
          clause(atom("context_matches", lit("stage"), lit("a"))),
          clause(atom("node_attr", v("N"), lit("marker"), lit("to_b"))),
          clause(atom("offers_action", v("N"), lit("activate")))
        ],
        action: "activate", target: v("N")
      }),
      makeRule({
        id: "r_go_a",
        when: [
          clause(atom("context_matches", lit("stage"), lit("b"))),
          clause(atom("node_attr", v("N"), lit("marker"), lit("to_a"))),
          clause(atom("offers_action", v("N"), lit("activate")))
        ],
        action: "activate", target: v("N")
      })
    ]);
    const goal: GoalSpec = {
      id: "goal_never", kind: "achieve_facts",
      facts: [clause(atom("context_matches", lit("reached_unreachable"), lit("yes")))]
    };
    const nodes: EnvironmentNode[] = [
      { ref: "ref_to_b", attributes: { role: "control", code: "to_b", label: "Go B", marker: "to_b" }, actions: ["activate"] },
      { ref: "ref_to_a", attributes: { role: "control", code: "to_a", label: "Go A", marker: "to_a" }, actions: ["activate"] }
    ];
    let current: EnvironmentView = { settled: true, context: { stage: "a" }, nodes };
    const dispatchedRefs: string[] = [];

    const outcome = await runSymbolicFluxNode({
      environment: env, kb, goal,
      getView: () => current,
      dispatch: (req) => {
        dispatchedRefs.push(req.targetRef ?? "");
        current = { settled: true, context: { stage: req.targetRef === "ref_to_b" ? "b" : "a" }, nodes };
        return { ok: true, view: current };
      },
      decideStep: (stepInput) => decideNextSymbolicStep({ ...stepInput, history: [] }),
      verifyOffline: () => ({ ok: true })
    });

    expect(outcome.status).toBe("failed");
    expect(outcome.endingCode).toBe("short_cycle_detected");
    expect(outcome.repeatGuardRefusal?.code).toBe("short_cycle_detected");
    expect(dispatchedRefs).toEqual(["ref_to_b", "ref_to_a"]);
  });
});

describe("target_ref_unresolved focus-cone root-cause regression", () => {
  function makeLargePrunedFixture(stage: string, markerPresent: boolean): EnvironmentView {
    const items: EnvironmentNode[] = [];
    for (let i = 0; i < 450; i += 1) {
      if (i === 225) {
        items.push({
          ref: "ref_pruned_target",
          attributes: {
            role: "item", code: "slot_225", label: "slot 225",
            ...(markerPresent ? { marker: "hidden_filter" } : {})
          },
          actions: ["activate"]
        });
      } else {
        items.push({ ref: `ref_noise_${String(i)}`, attributes: { role: "item", code: `noise_${String(i)}`, label: `entry_${String(i)}` } });
      }
    }
    return {
      settled: true,
      context: { stage },
      nodes: [
        {
          ref: "ref_root",
          attributes: { role: "workspace", code: "root", label: "root workspace" },
          children: [{ ref: "ref_pool", attributes: { role: "list", code: "pool", label: "entries" }, children: items }]
        }
      ]
    };
  }

  it("keeps createFluxNodeSymbolicHost decideStep aligned with pruned workingMemory so it never emits a pruned-out targetNodeId", async () => {
    const env = createEnv();
    const rule: ConnectionRule = {
      ...makeRule({
        id: "l1.trans.hidden-filter",
        when: [
          clause(atom("node_attr", v("N", "nodeId"), lit("marker"), lit("hidden_filter"))),
          clause(atom("offers_action", v("N", "nodeId"), lit("activate")))
        ],
        action: "activate", target: v("N", "nodeId")
      }),
      layer: "l1_global"
    };
    const dir = await mkdtemp(path.join(tmpdir(), "fxkm-focus-cone-ref-"));
    const l1Path = path.join(dir, "l1.fxkm");
    const builder = createFxkmBuilder({ layer: "l1_global" });
    builder.pushRule(encodeRuleForFxkm(rule));
    builder.finish(l1Path);
    const modelDb = await openLayeredModelDatabase({ globalPath: l1Path });
    cleanups.push(async () => {
      await modelDb.close();
      await rm(dir, { recursive: true, force: true });
    });

    const goal: GoalSpec = {
      id: "goal_unlocked", kind: "sequence", latchCompleted: true,
      steps: [{
        id: "step_unlock", kind: "achieve_facts",
        facts: [clause(atom("context_matches", lit("stage_done"), lit("yes")))]
      }]
    };
    const view0 = makeLargePrunedFixture("start", true);
    const view1: EnvironmentView = { ...makeLargePrunedFixture("done", false), context: { stage: "done", stage_done: "yes" } };
    const pruned = pruneViewToFocusCone(view0, { goal });
    expect(pruned.mask.pruned).toBe(true);
    expect(collectRefs(pruned.view.nodes).has("ref_pruned_target")).toBe(false);

    let current = view0;
    const dispatchedRefs: string[] = [];
    const host = createFluxNodeSymbolicHost({
      modelDb,
      onEngineLog: () => {},
      resolveEnvironment: () => ({
        environment: env, goal,
        getView: () => current,
        dispatch: (req) => {
          dispatchedRefs.push(req.targetRef ?? "");
          if (req.targetRef === "ref_pruned_target") current = view1;
          return { ok: true, view: current };
        }
      })
    });
    cleanups.push(() => host.close());

    const parsedSpec = parseFluxNodeSpec({
      name: "test.focus-cone-host-ref", start: "about:blank", runtime: "neutral",
      scope: { acts: [] }, goal: "Reach stage done"
    });
    if (!parsedSpec.ok) throw new Error(parsedSpec.issues.map((i) => i.message).join("; "));
    const binding = await host.prepare({
      registered: { name: parsedSpec.value.name, flowId: "flow.fc", projectId: "proj.fc", specHash: "h1", flowPath: "flows/fc.json", spec: parsedSpec.value, registeredAt: 0 },
      spec: parsedSpec.value, runId: "run.fc", flowId: "flow.fc", projectId: "proj.fc", actScope: "scope.fc",
      goalText: parsedSpec.value.goal, inputs: {},
      options: { mode: "explore", reasoner: "symbolic", offlineEngine: false, recordings: false, teacherOnGap: "off", retries: 0, judge: "off", budgetUsd: 0, prediction: "off" },
      repeatPolicy: { mode: "strict" }, permittedConsequences: [], permittedActs: []
    });
    cleanups.push(async () => { await binding.close?.(); });

    // Direct contract check: when given pruned workingMemory, host must not return a nodeId absent from pruned workingMemory.
    await binding.getView();
    const prunedWm = ingestEnvironmentView({ environment: env, view: pruned.view, lexicon: [], viewSequence: 0, observedAtMs: 0 });
    const prunedInf = runStratifiedInference({ kb: binding.kb, workingMemory: prunedWm });
    const prunedDec = binding.decideStep!({ kb: binding.kb, workingMemory: prunedWm, inferenceState: prunedInf, goal, environment: env });
    expect(prunedDec.status).toBe("knowledge_gap");
    expect(prunedDec.action).toBeUndefined();

    // End-to-end check inside runSymbolicFluxNode: widens cleanly and resolves ref_pruned_target without target_ref_unresolved.
    const outcome = await runSymbolicFluxNode({
      environment: env, kb: binding.kb, goal,
      getView: binding.getView, dispatch: binding.dispatch, decideStep: binding.decideStep!,
      options: { offlineEngine: false, recordings: false, teacherOnGap: "off" }
    });
    expect(outcome.status, `${outcome.endingCode}: ${outcome.reason ?? ""}`).toBe("achieved");
    expect(dispatchedRefs).toEqual(["ref_pruned_target"]);
  });

  it("widens a pruned focus cone before returning target_ref_unresolved, and fails closed if still unresolvable on the full view", async () => {
    const env = createEnv();
    const kb = buildKb(env, "fluxiq.test.target-ref-guard", []);
    const goal: GoalSpec = {
      id: "goal_done", kind: "achieve_facts",
      facts: [clause(atom("context_matches", lit("stage"), lit("done")))]
    };
    const view0 = makeLargePrunedFixture("start", true);
    const view1 = makeLargePrunedFixture("done", false);
    const fullWm = ingestEnvironmentView({ environment: env, view: view0, lexicon: [], viewSequence: 0, observedAtMs: 0 });
    const hiddenNodeId = [...fullWm.nodes.values()].find((n) => n.attributes.code === "slot_225")!.nodeId;
    const pruned = pruneViewToFocusCone(view0, { goal });
    expect(pruned.mask.pruned).toBe(true);
    expect(collectRefs(pruned.view.nodes).has("ref_pruned_target")).toBe(false);

    let current = view0;
    let sawFullView = false;
    const outcome = await runSymbolicFluxNode({
      environment: env, kb, goal,
      getView: () => current,
      dispatch: (req) => {
        if (req.targetRef === "ref_pruned_target") current = view1;
        return { ok: true, view: current };
      },
      decideStep: (stepInput) => {
        if (stepInput.workingMemory.context.stage === "done") {
          return {
            status: "achieved",
            goalEvaluation: { truth: "true", details: "done" },
            proofTree: { id: "p_done", snapshotId: stepInput.workingMemory.snapshotId, modelDigest: kb.modelDigest, stepIndex: stepInput.workingMemory.stepIndex, decidedAtMs: 0, goalId: "goal_done", derivation: [], runnerUps: [] }
          };
        }
        if (stepInput.workingMemory.resolveRef(hiddenNodeId) !== undefined) sawFullView = true;
        return {
          status: "act",
          goalEvaluation: { truth: "unknown", details: "pick hidden target" },
          action: { action: "activate", targetNodeId: hiddenNodeId, params: {}, safety: "reversible", requiresPermission: false, actionKey: buildActionKey("activate", hiddenNodeId, {}) },
          requiresPermission: false,
          proofTree: { id: "p_act", snapshotId: stepInput.workingMemory.snapshotId, modelDigest: kb.modelDigest, stepIndex: stepInput.workingMemory.stepIndex, decidedAtMs: 0, goalId: "goal_done", derivation: [], runnerUps: [] }
        };
      },
      options: { offlineEngine: false, recordings: false, teacherOnGap: "off" }
    });

    expect(sawFullView).toBe(true);
    expect(outcome.status, `${outcome.endingCode}: ${outcome.reason ?? ""}`).toBe("achieved");

    // Fail-closed check: a truly nonexistent nodeId on the full view still returns target_ref_unresolved.
    const missingOutcome = await runSymbolicFluxNode({
      environment: env, kb, goal,
      getView: () => view0,
      dispatch: () => ({ ok: true, view: view0 }),
      decideStep: (stepInput) => ({
        status: "act",
        goalEvaluation: { truth: "unknown", details: "ghost" },
        action: { action: "activate", targetNodeId: "nghost000", params: {}, safety: "reversible", requiresPermission: false, actionKey: buildActionKey("activate", "nghost000", {}) },
        requiresPermission: false,
        proofTree: { id: "p_ghost", snapshotId: stepInput.workingMemory.snapshotId, modelDigest: kb.modelDigest, stepIndex: stepInput.workingMemory.stepIndex, decidedAtMs: 0, goalId: "goal_done", derivation: [], runnerUps: [] }
      }),
      options: { offlineEngine: false, recordings: false, teacherOnGap: "off" }
    });
    expect(missingOutcome.status).toBe("failed");
    expect(missingOutcome.endingCode).toBe("target_ref_unresolved");
  });
});
