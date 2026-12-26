import { describe, expect, it } from "vitest";
import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";
import type { Environment, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { runStratifiedInference } from "../../inference/index.ts";
import type { DerivedFact, InferenceState } from "../../inference/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";
import {
  buildSafeProbeKey,
  countTriedPassiveProbesAtState,
  rankSafeProbesByInfoGain,
  selectSafeProbeCandidate
} from "../index.ts";
import type { InfoGainProbeInputEntry } from "../index.ts";
import { buildScreenGoal, ingestWithGrounding } from "./probe-fixture.ts";

function createDiversityEnv(): Environment {
  return defineEnvironment({
    id: "synthetic-diversity-env",
    title: "Synthetic Diversity Environment",
    runtime: "synthetic-diversity-env",
    attributes: {
      role: { weight: 3, compare: "exact" },
      label: { weight: 4, compare: "text" },
      closed: { state: true, modelFormat: "flag" },
      expanded: { state: true, modelFormat: "flag" },
      open: { state: true, modelFormat: "flag" },
      disabled: { state: true, modelFormat: "flag" },
      hidden: { state: true, modelFormat: "flag" }
    },
    identity: {
      idFrom: ["role", "label"],
      sameNodeAt: 0.7,
      ambiguousWithin: 0.1
    },
    actions: {
      read: {
        description: "Read node details without modifying view state.",
        params: z.object({ target: environmentNodeId() }),
        returns: "data",
        explorable: true
      },
      inspect: {
        description: "Inspect node metadata without modifying view state.",
        params: z.object({ target: environmentNodeId() }),
        returns: "data",
        explorable: true
      },
      hover: {
        description: "Passive hover observation over a node.",
        params: z.object({ target: environmentNodeId() }),
        returns: "view",
        explorable: true
      },
      toggle: {
        description: "Toggle a reversible control or disclosure section.",
        params: z.object({ target: environmentNodeId() }),
        returns: "view",
        explorable: true
      },
      activate: {
        description: "Activate a reversible control.",
        params: z.object({ target: environmentNodeId() }),
        returns: "view",
        explorable: true
      },
      keypress: {
        description: "Send a reversible targetless keyboard shortcut.",
        params: z.object({}),
        returns: "view",
        explorable: true
      },
      commit: {
        description: "Execute a lasting irreversible commitment.",
        params: z.object({ target: environmentNodeId() }),
        returns: "view",
        lasting: "send"
      }
    },
    guidance: {
      instructions: "Probe safely and diversify across reversible modalities."
    },
    words: {
      view: "screen",
      node: "item"
    }
  });
}

function buildCrowdedMixedView(): EnvironmentView {
  return {
    settled: true,
    context: { screen: "workspace_panel" },
    nodes: [
      { ref: "r-1", attributes: { role: "control", label: "Panel Alpha" }, actions: ["read"] },
      { ref: "r-2", attributes: { role: "control", label: "Panel Beta" }, actions: ["read"] },
      { ref: "r-3", attributes: { role: "control", label: "Panel Gamma" }, actions: ["read"] },
      { ref: "r-4", attributes: { role: "control", label: "Panel Delta" }, actions: ["read"] },
      { ref: "r-5", attributes: { role: "control", label: "Panel Epsilon" }, actions: ["read"] },
      { ref: "h-1", attributes: { role: "control", label: "Status Badge" }, actions: ["hover"] },
      { ref: "g-1", attributes: { role: "control", label: "Utility Action" }, actions: ["activate"] },
      { ref: "g-2", attributes: { role: "control", label: "Alternate Action" }, actions: ["activate"] },
      {
        ref: "d-1",
        attributes: { role: "control", label: "More Sections", closed: true },
        actions: ["toggle"]
      },
      {
        ref: "pay-1",
        attributes: { role: "control", label: "Finalize Transfer" },
        actions: ["commit"]
      }
    ]
  };
}

describe("safe-prober modality diversity", () => {
  it("Step 0 prefers read_only first, then Step 1 diversifies to closed disclosure instead of repeating passive read", () => {
    const env = createDiversityEnv();
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0], env);
    const wm = ingestWithGrounding(env, buildCrowdedMixedView(), 0);
    const inferenceState = runStratifiedInference({ kb, workingMemory: wm });
    const goal = buildScreenGoal("goal-panel", "target_view");

    const tried = new Set<string>();
    const step0 = selectSafeProbeCandidate({
      environment: env,
      workingMemory: wm,
      triedProbeKeys: tried,
      knowledgeBase: kb,
      goal,
      inferenceState
    });
    expect(step0).toBeDefined();
    expect(step0?.action).toBe("read");
    expect(step0?.safety).toBe("read_only");

    // Simulate unchanged stateSignature after the first passive read probe.
    tried.add(step0!.probeKey);
    const step1 = selectSafeProbeCandidate({
      environment: env,
      workingMemory: wm,
      triedProbeKeys: tried,
      knowledgeBase: kb,
      goal,
      inferenceState
    });
    expect(step1).toBeDefined();
    expect(step1?.action).toBe("toggle");
    expect(step1?.safety).toBe("reversible");
    expect(wm.resolveRef(step1!.targetNodeId!)).toBe("d-1");
    expect(step1?.action).not.toBe("read");
    expect(step1?.action).not.toBe("hover");

    // Walk remaining consecutive slots at the unchanged state to verify no passive read storm.
    const sequence = [step0!, step1!];
    tried.add(step1!.probeKey);
    for (let i = 2; i < 5; i += 1) {
      const next = selectSafeProbeCandidate({
        environment: env,
        workingMemory: wm,
        triedProbeKeys: tried,
        knowledgeBase: kb,
        goal,
        inferenceState
      });
      expect(next).toBeDefined();
      expect(next?.safety).not.toBe("lasting");
      expect(next?.action).not.toBe("read");
      expect(next?.action).not.toBe("hover");
      sequence.push(next!);
      tried.add(next!.probeKey);
    }

    expect(sequence.map((item) => item.action)).toContain("toggle");
    expect(sequence.map((item) => item.action)).toContain("activate");
    expect(sequence.map((item) => item.action)).toContain("keypress");
    expect(sequence.filter((item) => item.action === "read")).toHaveLength(1);
    expect(sequence.every((item) => item.action !== "commit")).toBe(true);

    // Once all 4 non-passive reversible probes are exhausted, safe fallback returns passive probes (never commit).
    const fallbackStep = selectSafeProbeCandidate({
      environment: env,
      workingMemory: wm,
      triedProbeKeys: tried,
      knowledgeBase: kb,
      goal,
      inferenceState
    });
    expect(fallbackStep).toBeDefined();
    expect(fallbackStep?.action).toBe("read");
    expect(fallbackStep?.safety).toBe("read_only");
  });

  it("lets a strongly goal-matching reversible control outrank an unrelated closed disclosure after passive read", () => {
    const env = createDiversityEnv();
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0], env);
    const view: EnvironmentView = {
      settled: true,
      context: { screen: "workspace_panel" },
      nodes: [
        { ref: "r-1", attributes: { role: "control", label: "Overview" }, actions: ["read"] },
        { ref: "r-2", attributes: { role: "control", label: "Summary" }, actions: ["read"] },
        {
          ref: "d-1",
          attributes: { role: "control", label: "Auxiliary Drawer", closed: true },
          actions: ["toggle"]
        },
        {
          ref: "g-match",
          attributes: { role: "control", label: "Open Billing Ledger" },
          actions: ["activate"]
        }
      ]
    };
    const wm = ingestWithGrounding(env, view, 0);
    const inferenceState = runStratifiedInference({ kb, workingMemory: wm });
    const goal = {
      ...buildScreenGoal("goal-ledger", "billing_ready"),
      inputBindings: { targetLabel: "Open Billing Ledger" }
    };
    const readNode = [...wm.nodes.values()].find((n) => wm.resolveRef(n.nodeId) === "r-1")!;
    const tried = new Set<string>([buildSafeProbeKey(wm.stateSignature, "read", readNode.nodeId, {})]);

    const picked = selectSafeProbeCandidate({
      environment: env,
      workingMemory: wm,
      triedProbeKeys: tried,
      knowledgeBase: kb,
      goal,
      inferenceState
    });
    expect(picked?.action).toBe("activate");
    expect(wm.resolveRef(picked!.targetNodeId!)).toBe("g-match");
  });

  it("never selects a lasting action or auth-gated probe even after passive reads are deprioritized", () => {
    const env = createDiversityEnv();
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0], env);
    const passiveAndLastingView: EnvironmentView = {
      settled: true,
      context: { screen: "review_panel" },
      nodes: [
        { ref: "r-1", attributes: { role: "control", label: "Summary One" }, actions: ["read"] },
        { ref: "r-2", attributes: { role: "control", label: "Summary Two" }, actions: ["read"] },
        {
          ref: "pay-1",
          attributes: { role: "control", label: "Commit Payment", closed: true },
          actions: ["commit"]
        }
      ]
    };
    const envNoTargetless = defineEnvironment({
      id: "synthetic-no-targetless-env",
      title: "No Targetless Actions Env",
      runtime: "synthetic-no-targetless-env",
      attributes: {
        role: { weight: 3, compare: "exact" },
        label: { weight: 4, compare: "text" },
        closed: { state: true, modelFormat: "flag" }
      },
      identity: { idFrom: ["role", "label"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
      actions: {
        read: {
          description: "Read node details.",
          params: z.object({ target: environmentNodeId() }),
          returns: "data",
          explorable: true
        },
        commit: {
          description: "Lasting commit action.",
          params: z.object({ target: environmentNodeId() }),
          returns: "view",
          lasting: "send"
        }
      },
      guidance: { instructions: "Never probe lasting actions." },
      words: { view: "screen", node: "item" }
    });
    const wm = ingestEnvironmentView({ environment: envNoTargetless, view: passiveAndLastingView, viewSequence: 0 });
    const r1 = [...wm.nodes.values()].find((n) => wm.resolveRef(n.nodeId) === "r-1")!;
    const pay = [...wm.nodes.values()].find((n) => wm.resolveRef(n.nodeId) === "pay-1")!;
    const tried = new Set<string>([buildSafeProbeKey(wm.stateSignature, "read", r1.nodeId, {})]);

    // Falls back to the remaining passive read probe rather than touching commit or returning undefined.
    const fallback = selectSafeProbeCandidate({
      environment: envNoTargetless,
      workingMemory: wm,
      triedProbeKeys: tried,
      knowledgeBase: compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0], envNoTargetless)
    });
    expect(fallback?.action).toBe("read");
    expect(wm.resolveRef(fallback!.targetNodeId!)).toBe("r-2");
    expect(fallback?.safety).toBe("read_only");

    // Direct rankSafeProbesByInfoGain call still strips lasting candidates under deprioritization.
    const r2 = [...wm.nodes.values()].find((n) => wm.resolveRef(n.nodeId) === "r-2")!;
    const entries: InfoGainProbeInputEntry[] = [
      {
        goalScore: 50,
        isReadOnly: false,
        candidate: {
          action: "commit",
          targetNodeId: pay.nodeId,
          params: {},
          safety: "lasting",
          actionKey: `commit::${pay.nodeId}::{}`,
          probeKey: buildSafeProbeKey(wm.stateSignature, "commit", pay.nodeId, {}),
          rationale: "unsafe"
        }
      },
      {
        goalScore: 1,
        isReadOnly: true,
        candidate: {
          action: "read",
          targetNodeId: r2.nodeId,
          params: {},
          safety: "read_only",
          actionKey: `read::${r2.nodeId}::{}`,
          probeKey: buildSafeProbeKey(wm.stateSignature, "read", r2.nodeId, {}),
          rationale: "safe fallback"
        }
      }
    ];
    const ranked = rankSafeProbesByInfoGain({
      environment: envNoTargetless,
      workingMemory: wm,
      candidates: entries,
      triedProbeKeys: tried
    });
    expect(ranked.map((r) => r.candidate.action)).toEqual(["read"]);

    // Auth-gated view still fails closed (returns undefined) after passive read.
    const authWm = ingestWithGrounding(env, buildCrowdedMixedView(), 0);
    const authInf = runStratifiedInference({ kb, workingMemory: authWm });
    const authFact: DerivedFact = {
      id: "fact_test_auth_gate",
      predicate: "auth_required",
      args: [],
      truth: "true",
      ruleId: "test_auth_gate",
      stratum: 0,
      layer: "l2_environment",
      evidenceGrade: "observed_fact",
      bindings: {},
      supportingIds: [],
      derivationStep: {
        id: "step_test_auth_gate",
        kind: "fact_rule",
        sourceId: "test_auth_gate",
        atom: { predicate: "auth_required", args: [] },
        truth: "true"
      }
    };
    const authRequiredInf: InferenceState = {
      ...authInf,
      derivedFactsByPredicate: new Map<string, readonly DerivedFact[]>([
        ...authInf.derivedFactsByPredicate,
        ["auth_required", [authFact]]
      ])
    };
    const authReadNode = [...authWm.nodes.values()].find((n) => authWm.resolveRef(n.nodeId) === "r-1")!;
    const authTried = new Set<string>([buildSafeProbeKey(authWm.stateSignature, "read", authReadNode.nodeId, {})]);
    expect(
      selectSafeProbeCandidate({
        environment: env,
        workingMemory: authWm,
        triedProbeKeys: authTried,
        knowledgeBase: kb,
        goal: buildScreenGoal("goal-panel", "target_view"),
        inferenceState: authRequiredInf
      })
    ).toBeUndefined();
  });

  it("scopes passive probe counting strictly to the matching stateSignature and handles :: inside signatures", () => {
    const env = createDiversityEnv();
    const stateSig = "sig::v2::1";
    const keys = new Set<string>([
      buildSafeProbeKey("sig::v2::10", "read", "n1", {}),
      buildSafeProbeKey("other_sig", "inspect", "n2", {}),
      buildSafeProbeKey(stateSig, "toggle", "n3", {}),
      buildSafeProbeKey(stateSig, "read", "n4", {}),
      buildSafeProbeKey(stateSig, "inspect", "n5", {}),
      buildSafeProbeKey(stateSig, "hover", "n6", {})
    ]);
    expect(countTriedPassiveProbesAtState(keys, stateSig, env)).toBe(3);

    // Passive probes from another stateSignature do not trigger deprioritization at the new state.
    const wm = ingestWithGrounding(env, buildCrowdedMixedView(), 0);
    const otherStateTried = new Set<string>([
      buildSafeProbeKey(`${wm.stateSignature}_prev`, "read", "n1", {}),
      buildSafeProbeKey(`${wm.stateSignature}_prev`, "inspect", "n2", {})
    ]);
    const picked = selectSafeProbeCandidate({
      environment: env,
      workingMemory: wm,
      triedProbeKeys: otherStateTried,
      knowledgeBase: compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0], env),
      goal: buildScreenGoal("goal-panel", "target_view")
    });
    expect(picked?.action).toBe("read");
    expect(picked?.safety).toBe("read_only");
  });

  it("is deterministic across repeated calls and shuffled triedProbeKeys insertion orders", () => {
    const env = createDiversityEnv();
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0], env);
    const wm = ingestWithGrounding(env, buildCrowdedMixedView(), 0);
    const inferenceState = runStratifiedInference({ kb, workingMemory: wm });
    const goal = buildScreenGoal("goal-det", "target_view");

    const r1 = [...wm.nodes.values()].find((n) => wm.resolveRef(n.nodeId) === "r-1")!;
    const r2 = [...wm.nodes.values()].find((n) => wm.resolveRef(n.nodeId) === "r-2")!;
    const k1 = buildSafeProbeKey(wm.stateSignature, "read", r1.nodeId, {});
    const k2 = buildSafeProbeKey(wm.stateSignature, "read", r2.nodeId, {});

    const first = selectSafeProbeCandidate({
      environment: env,
      workingMemory: wm,
      triedProbeKeys: new Set<string>([k1, k2]),
      knowledgeBase: kb,
      goal,
      inferenceState
    });
    const second = selectSafeProbeCandidate({
      environment: env,
      workingMemory: wm,
      triedProbeKeys: new Set<string>([k2, k1]),
      knowledgeBase: kb,
      goal,
      inferenceState
    });
    const third = selectSafeProbeCandidate({
      environment: env,
      workingMemory: wm,
      triedProbeKeys: new Set<string>([k2, k1]),
      knowledgeBase: kb,
      goal,
      inferenceState
    });

    expect(first).toEqual(second);
    expect(second).toEqual(third);
    expect(first?.action).toBe("toggle");
  });
});
