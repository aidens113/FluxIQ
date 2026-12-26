import { describe, expect, it, vi } from "vitest";
import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
import type {
  ActionSafetyLevel, ConditionClause, FactAtom, FactTerm, GoalSpec,
  KnowledgePack, KnowledgePackDigestInput, TransitionExpectation, TransitionRule
} from "@fluxiq/contracts/connections";
import { defineEnvironment, environmentNodeId, z, type Environment, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { runStratifiedInference } from "../../inference/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { buildSuppressedCandidateKey, decideNextSymbolicStep } from "../../planner/index.ts";
import { computeViewStateDiff, ingestEnvironmentView } from "../../working-memory/index.ts";
import {
  MAX_ROLLBACKS_PER_STATE, auditAndMaybeRollbackExecution,
  createExecutionMonitorState, unlatchPriorSequenceStep
} from "../execution-monitor.ts";
import { runSymbolicFluxNode } from "../index.ts";

const lit = (value: string | number | boolean | null): FactTerm => ({ kind: "literal", value });
const v = (name: string, valueType?: string): FactTerm =>
  valueType !== undefined ? { kind: "variable", name, valueType } : { kind: "variable", name };
const atom = (predicate: string, ...args: FactTerm[]): FactAtom => ({ predicate, args });
const whenClause = (factAtom: FactAtom, expectedTruth?: "true" | "false" | "unknown"): ConditionClause =>
  expectedTruth !== undefined ? { atom: factAtom, expectedTruth } : { atom: factAtom };

const makeScore = (ruleId: string, totalScore: number) => ({
  formulaVersion: "1.0.0", layer: "l2_environment" as const, evidenceGrade: "validated" as const,
  totalScore, tieBreakerId: ruleId, contributions: [],
  provenance: { supportCount: 5, distinctContextCount: 2, logicalCounterexampleCount: 0, environmentFaultCount: 0, specificity: 2, recencyMs: 1_000, linguisticMatchStrength: 1, supportIds: ["exec-mon-test"], logicalCounterexampleIds: [], source: "exec-mon-test" }
});

function makeRule(params: {
  id: string; role: string; action?: string; safety?: ActionSafetyLevel;
  supportCount?: number; expect?: readonly TransitionExpectation[];
  extraWhen?: readonly ConditionClause[];
}): TransitionRule {
  const when = [
    whenClause(atom("node_attr", v("ctrl", "nodeId"), lit("role"), lit(params.role))),
    whenClause(atom("offers_action", v("ctrl", "nodeId"), lit(params.action ?? "activate"))),
    ...(params.extraWhen ?? [])
  ];
  return {
    kind: "transition", id: params.id, name: params.id, layer: "l2_environment",
    evidenceGrade: "validated",
    provenance: {
      supportCount: params.supportCount ?? 5, distinctContextCount: 2,
      logicalCounterexampleCount: 0, environmentFaultCount: 0, specificity: when.length,
      recencyMs: 1_000, linguisticMatchStrength: 1, supportIds: ["exec-mon-test"],
      logicalCounterexampleIds: [], source: "exec-mon-test"
    },
    when, do: { action: params.action ?? "activate", target: v("ctrl", "nodeId") },
    expect: [...(params.expect ?? [])], safety: params.safety ?? "reversible", enabled: true
  };
}

function makeEnv(opts: {
  withBack?: boolean; withKeypress?: boolean;
  activateLasting?: "money" | "change" | "send" | "delete";
  lastingAct?: Environment["lastingAct"];
} = {}) {
  return defineEnvironment({
    id: "exec-monitor-test-env", title: "Execution Monitor Test Env", runtime: "neutral",
    attributes: {
      role: { weight: 3, compare: "exact" },
      kind: { weight: 2, compare: "exact" },
      label: { weight: 4, compare: "text" },
      view_state: { state: true }
    },
    identity: { idFrom: ["role", "label"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
    actions: {
      activate: {
        description: "Activate control.", params: z.object({ target: environmentNodeId() }), returns: "view",
        ...(opts.activateLasting !== undefined ? { lasting: opts.activateLasting } : {})
      },
      ...(opts.withBack !== false ? {
        back: { description: "Go back.", params: z.object({}), returns: "view", explorable: true }
      } : {}),
      ...(opts.withKeypress === true ? {
        keypress: { description: "Press key.", params: z.object({ key: z.string() }), returns: "view", explorable: true }
      } : {})
    },
    ...(opts.lastingAct !== undefined ? { lastingAct: opts.lastingAct } : {}),
    guidance: { instructions: "Operate controls." },
    words: { view: "screen", node: "item" }
  });
}

function compileRules(env: ReturnType<typeof makeEnv>, rules: readonly TransitionRule[]) {
  const payload: KnowledgePackDigestInput = {
    schemaVersion: "1.0.0", id: "test.exec-monitor.l2", version: "0.1.0",
    name: "Exec Monitor Pack", layer: "l2_environment", dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id],
    facts: [], lexicon: [], rules: [...rules]
  };
  const pack: KnowledgePack = { ...payload, digest: computeKnowledgePackDigest(payload) };
  return compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, pack], env);
}

describe("Online post-act expectation monitor & bounded rollback", () => {
  it("suppresses a no_effect candidate whose expect failed and pivots immediately to runner-up #2", async () => {
    const env = makeEnv();
    const kb = compileRules(env, [
      makeRule({
        id: "rule.primary", role: "primary_btn", safety: "read_only", supportCount: 20,
        expect: [{ kind: "context_changed", field: "screen", expectedValue: lit("done") }]
      }),
      makeRule({
        id: "rule.runner_up", role: "fallback_btn", safety: "read_only", supportCount: 5,
        expect: [{ kind: "context_changed", field: "screen", expectedValue: lit("done") }]
      })
    ]);
    let screen = "home";
    const view = (): EnvironmentView => ({
      settled: true, context: { screen },
      nodes: screen === "done"
        ? [{ ref: "ok", attributes: { role: "status", label: "Completed", view_state: "done" } }]
        : [
            { ref: "btn-1", attributes: { role: "primary_btn", label: "Primary" }, actions: ["activate"] },
            { ref: "btn-2", attributes: { role: "fallback_btn", label: "Fallback" }, actions: ["activate"] }
          ]
    });
    const dispatched: string[] = [];
    const outcome = await runSymbolicFluxNode({
      environment: env, kb,
      goal: { id: "reach-done", kind: "achieve_facts", facts: [whenClause(atom("view_context", lit("screen"), lit("done")))] },
      getView: view, verifyOffline: () => ({ ok: true }),
      dispatch: (req) => {
        dispatched.push(req.targetRef ?? req.action);
        if (req.targetRef === "btn-2") screen = "done";
        return { ok: true, view: view() };
      }
    });
    expect(outcome.status).toBe("achieved");
    expect(dispatched).toEqual(["btn-1", "btn-2"]);
    const secondProof = outcome.proofTrees[1];
    expect(secondProof?.winner?.ruleId).toBe("rule.runner_up");
    expect(secondProof?.runnerUps.some((r) => r.ruleId === "rule.primary" && r.reason === "cycle_detected" && (r.detail ?? "").includes("suppressed in session"))).toBe(true);
  });

  it("rolls back a strictly reversible view_blocked dead-end via back, unlatches prior sequence step, and pivots to runner-up #2", async () => {
    const env = makeEnv({ withBack: true });
    const kb = compileRules(env, [
      makeRule({
        id: "rule.step0", role: "prep_btn", safety: "reversible", supportCount: 30,
        expect: [{ kind: "context_changed", field: "screen", expectedValue: lit("ready") }],
        extraWhen: [whenClause(atom("view_context", lit("screen"), lit("start")))]
      }),
      makeRule({
        id: "rule.dead_end", role: "bad_btn", safety: "reversible", supportCount: 20,
        extraWhen: [whenClause(atom("view_context", lit("screen"), lit("ready")))]
      }),
      makeRule({
        id: "rule.good_path", role: "good_btn", safety: "reversible", supportCount: 5,
        extraWhen: [whenClause(atom("view_context", lit("screen"), lit("ready")))]
      })
    ]);
    let screen = "start";
    const view = (): EnvironmentView => ({
      settled: true, context: { screen },
      nodes: screen === "start"
        ? [{ ref: "prep", attributes: { role: "prep_btn", label: "Prepare" }, actions: ["activate"] }]
        : screen === "ready"
          ? [
              { ref: "bad", attributes: { role: "bad_btn", label: "Bad Path" }, actions: ["activate"] },
              { ref: "good", attributes: { role: "good_btn", label: "Good Path" }, actions: ["activate"] }
            ]
          : screen === "blocked"
            ? [{ ref: "err", attributes: { role: "alert", label: "Validation failed", view_state: "validation_error" } }]
            : [{ ref: "fin", attributes: { role: "status", label: "Done", view_state: "done" } }]
    });
    const dispatched: string[] = [];
    const seenLatches: (readonly number[])[] = [];
    const goal: GoalSpec = {
      id: "seq-goal", kind: "sequence",
      steps: [
        { id: "s0", kind: "achieve_facts", facts: [whenClause(atom("view_context", lit("screen"), lit("ready")))] },
        { id: "s1", kind: "achieve_facts", facts: [whenClause(atom("view_context", lit("screen"), lit("done")))] }
      ]
    };
    const outcome = await runSymbolicFluxNode({
      environment: env, kb, goal, getView: view, verifyOffline: () => ({ ok: true }),
      decideStep: (stepInput) => {
        seenLatches.push([...(stepInput.trackingState?.latchedStepIndices ?? [])]);
        return decideNextSymbolicStep(stepInput);
      },
      dispatch: (req) => {
        dispatched.push(req.action === "back" ? "back" : (req.targetRef ?? req.action));
        if (req.action === "back") screen = "ready";
        else if (req.targetRef === "prep") screen = "ready";
        else if (req.targetRef === "bad") screen = "blocked";
        else if (req.targetRef === "good") screen = "done";
        return { ok: true, view: view() };
      }
    });
    expect(outcome.status).toBe("achieved");
    expect(dispatched).toEqual(["prep", "bad", "back", "good"]);
    // After rollback on step 2, prior sequence step 0 was unlatched before re-deciding on "ready".
    expect(seenLatches[2]).toEqual([]);
  });

  it("rolls back a wrong_transition via Escape when an overlay is active and respects MAX_ROLLBACKS_PER_STATE = 2", async () => {
    const env = makeEnv({ withBack: true, withKeypress: true });
    const kb = compileRules(env, [
      makeRule({
        id: "rule.overlay_trap", role: "trap_btn", safety: "reversible", supportCount: 15,
        expect: [{ kind: "context_changed", field: "screen", expectedValue: lit("done") }]
      })
    ]);
    const monitorState = createExecutionMonitorState();
    const beforeView: EnvironmentView = {
      settled: true, context: { screen: "home" },
      nodes: [{ ref: "trap", attributes: { role: "trap_btn", label: "Trap" }, actions: ["activate"] }]
    };
    const afterOverlayView: EnvironmentView = {
      settled: true, context: { screen: "wrong" },
      nodes: [{ ref: "dlg", attributes: { role: "dialog", label: "Unexpected overlay" } }]
    };
    const beforeMemory = ingestEnvironmentView({ environment: env, view: beforeView, lexicon: kb.lexicon, viewSequence: 0, observedAtMs: 0 });
    const afterMemory = ingestEnvironmentView({ environment: env, view: afterOverlayView, previous: beforeMemory, lexicon: kb.lexicon, viewSequence: 1, observedAtMs: 1_000 });
    const beforeInference = runStratifiedInference({ kb, workingMemory: beforeMemory });
    const diff = computeViewStateDiff(beforeMemory, afterMemory, undefined, { actionId: "activate", recordedAtMs: 1_000 });
    const goal: GoalSpec = { id: "g", kind: "achieve_facts", facts: [whenClause(atom("view_context", lit("screen"), lit("done")))] };
    const dispatch = vi.fn(async () => ({ ok: true, view: beforeView }));

    const runAudit = (ruleId: string) => auditAndMaybeRollbackExecution({
      monitorState, environment: env, kb, goal, skipInference: false, isSafeProbe: false,
      beforeMemory, beforeInference, afterMemory, afterView: afterOverlayView, afterObservedAtMs: 1_000, diff,
      action: "activate", targetNodeId: beforeMemory.rootNodeIds[0]!, params: {}, safety: "reversible",
      dispatchResult: { ok: true, view: afterOverlayView },
      proofTree: {
        id: "pt", snapshotId: beforeMemory.snapshotId, modelDigest: kb.modelDigest, stepIndex: 0, decidedAtMs: 0, goalId: "g",
        winner: { ruleId, ruleKind: "transition", layer: "l2_environment", evidenceGrade: "validated", bindings: {}, scoreBreakdown: makeScore(ruleId, 100), action: { action: "activate" } },
        derivation: [], runnerUps: []
      },
      history: [], dataReturned: [], trackingState: {}, dispatch, getView: () => beforeView,
      ingestView: (vw, prev, ts) => ingestEnvironmentView({ environment: env, view: vw, previous: prev, lexicon: kb.lexicon, viewSequence: prev.stepIndex + 1, observedAtMs: ts }),
      nextObservedAtMs: () => 2_000
    });

    const a1 = await runAudit("rule.overlay_trap");
    expect(a1.outcome).toBe("wrong_transition");
    expect(a1.rolledBack).toBe(true);
    expect(a1.rollbackAction).toEqual({ action: "keypress", params: { key: "Escape" }, safety: "reversible" });
    expect(monitorState.suppressedCandidates.has(buildSuppressedCandidateKey(beforeMemory.stateSignature, "rule.overlay_trap", beforeMemory.rootNodeIds[0]))).toBe(true);
    const a2 = await runAudit("rule.overlay_trap");
    expect(a2.rolledBack).toBe(true);
    expect(MAX_ROLLBACKS_PER_STATE).toBe(2);
    const a3 = await runAudit("rule.overlay_trap");
    expect(a3.rolledBack).toBe(false);
    expect(dispatch).toHaveBeenCalledTimes(2);
  });

  it("NEVER rolls back a lasting action (by safety, action contract, lastingAct, or dispatchResult.lasting) and never penalizes unsettled environment faults", async () => {
    const beforeView: EnvironmentView = {
      settled: true, context: { screen: "checkout" },
      nodes: [{ ref: "pay", attributes: { role: "pay_btn", label: "Pay Now" }, actions: ["activate"] }]
    };
    const afterBlockedView: EnvironmentView = {
      settled: true, context: { screen: "receipt_err" },
      nodes: [{ ref: "err", attributes: { role: "alert", label: "Error", view_state: "validation_error" } }]
    };
    const afterUnsettledView: EnvironmentView = { settled: false, context: { screen: "checkout" }, nodes: [] };
    const goal: GoalSpec = { id: "g", kind: "achieve_facts", facts: [whenClause(atom("view_context", lit("screen"), lit("confirmed")))] };

    const cases: Array<{ label: string; env: ReturnType<typeof makeEnv>; safety: ActionSafetyLevel; dispatchLasting?: "money"; unsettled?: boolean; expectedOutcome: string }> = [
      { label: "safety=lasting", env: makeEnv({ withBack: true, withKeypress: true }), safety: "lasting", expectedOutcome: "wrong_transition" },
      { label: "env.actions.lasting", env: makeEnv({ withBack: true, activateLasting: "money" }), safety: "reversible", expectedOutcome: "wrong_transition" },
      { label: "env.lastingAct returns class", env: makeEnv({ withBack: true, lastingAct: () => "delete" }), safety: "reversible", expectedOutcome: "wrong_transition" },
      { label: "env.lastingAct throws (fail-closed)", env: makeEnv({ withBack: true, lastingAct: () => { throw new Error("boom"); } }), safety: "reversible", expectedOutcome: "wrong_transition" },
      { label: "dispatchResult.lasting", env: makeEnv({ withBack: true }), safety: "reversible", dispatchLasting: "money", expectedOutcome: "wrong_transition" },
      { label: "unsettled environment fault", env: makeEnv({ withBack: true }), safety: "reversible", unsettled: true, expectedOutcome: "environment_fault" }
    ];

    for (const tc of cases) {
      const kb = compileRules(tc.env, [
        makeRule({ id: "rule.act", role: "pay_btn", safety: tc.safety, expect: [{ kind: "context_changed", field: "screen", expectedValue: lit("confirmed") }] })
      ]);
      const monitorState = createExecutionMonitorState();
      const beforeMemory = ingestEnvironmentView({ environment: tc.env, view: beforeView, lexicon: kb.lexicon, viewSequence: 0, observedAtMs: 0 });
      const effectiveAfter = tc.unsettled === true ? afterUnsettledView : afterBlockedView;
      const afterMemory = ingestEnvironmentView({ environment: tc.env, view: effectiveAfter, previous: beforeMemory, lexicon: kb.lexicon, viewSequence: 1, observedAtMs: 1_000 });
      const diff = computeViewStateDiff(beforeMemory, afterMemory, undefined, { actionId: "activate", recordedAtMs: 1_000 });
      const targetNode = beforeMemory.nodes.get(beforeMemory.rootNodeIds[0]!);
      const dispatch = vi.fn(async () => ({ ok: true, view: beforeView }));
      const result = await auditAndMaybeRollbackExecution({
        monitorState, environment: tc.env, kb, goal, skipInference: false, isSafeProbe: false,
        beforeMemory, beforeInference: runStratifiedInference({ kb, workingMemory: beforeMemory }),
        afterMemory, afterView: effectiveAfter, afterObservedAtMs: 1_000, diff,
        action: "activate", targetNodeId: beforeMemory.rootNodeIds[0]!, ...(targetNode !== undefined ? { targetNode } : {}),
        params: {}, safety: tc.safety,
        dispatchResult: { ok: true, view: effectiveAfter, ...(tc.dispatchLasting !== undefined ? { lasting: tc.dispatchLasting } : {}) },
        proofTree: {
          id: "pt", snapshotId: beforeMemory.snapshotId, modelDigest: kb.modelDigest, stepIndex: 0, decidedAtMs: 0, goalId: "g",
          winner: { ruleId: "rule.act", ruleKind: "transition", layer: "l2_environment", evidenceGrade: "validated", bindings: {}, scoreBreakdown: makeScore("rule.act", 50), action: { action: "activate" } },
          derivation: [], runnerUps: []
        },
        history: [], dataReturned: [], trackingState: {}, dispatch, getView: () => effectiveAfter,
        ingestView: (vw, prev, ts) => ingestEnvironmentView({ environment: tc.env, view: vw, previous: prev, lexicon: kb.lexicon, viewSequence: prev.stepIndex + 1, observedAtMs: ts }),
        nextObservedAtMs: () => 2_000
      });
      expect(result.outcome, tc.label).toBe(tc.expectedOutcome);
      expect(result.rolledBack, tc.label).toBe(false);
      expect(dispatch, tc.label).not.toHaveBeenCalled();
      if (tc.unsettled === true) {
        expect(result.classification, tc.label).toBe("environment_fault");
        expect(monitorState.suppressedCandidates.size, tc.label).toBe(0);
      }
    }

    // Verify unlatchPriorSequenceStep removes highest prior index without committing new indices.
    const nextTracking = unlatchPriorSequenceStep(
      { latchedStepIndices: new Set([0, 1]) },
      { status: "act", goalEvaluation: { truth: "unknown", details: "" }, latchedStepIndices: new Set([0, 1, 2]), proofTree: { id: "p", snapshotId: "s", modelDigest: "m", stepIndex: 0, decidedAtMs: 0, goalId: "g", derivation: [], runnerUps: [] } }
    );
    expect([...(nextTracking.latchedStepIndices ?? [])]).toEqual([0]);
  });
});
