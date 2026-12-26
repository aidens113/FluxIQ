import { describe, expect, it } from "vitest";
import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
import type { KnowledgePackDigestInput } from "@fluxiq/contracts/connections";
import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { createSymbolicRepeatGuard, runSymbolicFluxNode } from "../../adapter/index.ts";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import {
  CausalVariableTracker,
  computeStableStateSignature,
  contextVariableKey,
  ingestEnvironmentView,
  nodeAttrVariableKey,
  nodePresenceVariableKey
} from "../index.ts";

function buildNoiseEnv() {
  return defineEnvironment({
    id: "causal-vars-env",
    title: "Causal Variables Test Env",
    runtime: "causal-vars-env",
    attributes: {
      role: { weight: 3, compare: "exact" },
      label: { weight: 4, compare: "text" },
      status: { state: true },
      clockText: { state: true },
      badge: { state: true }
    },
    identity: {
      idFrom: ["role", "label"],
      sameNodeAt: 0.7,
      ambiguousWithin: 0.1
    },
    actions: {
      read: {
        description: "Read node value.",
        params: z.object({ target: environmentNodeId() }),
        returns: "data",
        explorable: true
      },
      toggle: {
        description: "Toggle target status.",
        params: z.object({ target: environmentNodeId() }),
        returns: "view",
        explorable: true
      },
      filter: {
        description: "Filter listing.",
        params: z.object({ target: environmentNodeId() }),
        returns: "view",
        explorable: true
      },
      sort: {
        description: "Sort listing.",
        params: z.object({ target: environmentNodeId() }),
        returns: "view",
        explorable: true
      }
    },
    guidance: { instructions: "Operate safely." },
    words: { view: "screen", node: "item" }
  });
}

function makeView(params: {
  readonly clock: string;
  readonly status?: string;
  readonly badge?: string;
  readonly includeTickerNode?: boolean;
  readonly contextTimestamp?: string;
}): EnvironmentView {
  return {
    settled: true,
    ...(params.contextTimestamp !== undefined ? { context: { timestamp: params.contextTimestamp } } : {}),
    nodes: [
      {
        ref: "clock-ref",
        attributes: { role: "status", label: "Clock", clockText: params.clock },
        actions: ["read"]
      },
      {
        ref: "control-ref",
        attributes: { role: "control", label: "Switch", status: params.status ?? "off", badge: params.badge ?? "0" },
        actions: ["toggle", "filter", "sort", "read"]
      },
      ...(params.includeTickerNode
        ? [{ ref: "ticker-ref", attributes: { role: "banner", label: "Ticker", clockText: params.clock } }]
        : [])
    ]
  };
}

describe("CausalVariableTracker and computeStableStateSignature", () => {
  it("flags exogenous clock/context noise on read_only probes and keeps stable signature invariant for repeat-guard checks", () => {
    const env = buildNoiseEnv();
    const tracker = new CausalVariableTracker();

    const s0 = ingestEnvironmentView({ environment: env, view: makeView({ clock: "10:00:00", contextTimestamp: "t0" }), viewSequence: 0 });
    const s1 = ingestEnvironmentView({ environment: env, view: makeView({ clock: "10:00:01", contextTimestamp: "t1" }), previous: s0 });
    const s2 = ingestEnvironmentView({ environment: env, view: makeView({ clock: "10:00:02", contextTimestamp: "t2" }), previous: s1 });
    const s3 = ingestEnvironmentView({ environment: env, view: makeView({ clock: "10:00:03", contextTimestamp: "t3" }), previous: s2 });

    expect(s1.stateSignature).not.toBe(s0.stateSignature);
    expect(s2.stateSignature).not.toBe(s1.stateSignature);

    const clockNodeId = [...s0.nodes.values()].find((n) => n.attributes.label === "Clock")!.nodeId;
    const clockKey = nodeAttrVariableKey(clockNodeId, "clockText");
    const ctxTsKey = contextVariableKey("timestamp");

    tracker.observeTransition(s0, s1, { actionId: "read", targetNodeId: clockNodeId, safety: "read_only", stepIndex: 0 });
    expect(tracker.isNoiseConfirmed(clockKey)).toBe(false);
    expect(computeStableStateSignature(s1, tracker)).toBe(s1.stateSignature);

    tracker.observeTransition(s1, s2, { actionId: "read", targetNodeId: clockNodeId, safety: "read_only", stepIndex: 1 });
    expect(tracker.isNoiseConfirmed(clockKey)).toBe(true);
    expect(tracker.isNoiseConfirmed(ctxTsKey)).toBe(true);

    const stable1 = computeStableStateSignature(s1, tracker);
    const stable2 = computeStableStateSignature(s2, tracker);
    const stable3 = computeStableStateSignature(s3, tracker);
    expect(stable2).toBe(stable1);
    expect(stable3).toBe(stable2);

    const guard = createSymbolicRepeatGuard();
    guard.record({
      stepIndex: 1,
      action: "toggle",
      targetNodeId: clockNodeId,
      params: {},
      beforeStateSignature: stable1,
      afterStateSignature: stable2
    });
    const verdict = guard.check({
      environment: env,
      action: "toggle",
      targetNodeId: clockNodeId,
      params: {},
      stateSignature: stable3
    });
    expect(verdict.allowed).toBe(false);
    if (!verdict.allowed) {
      expect(verdict.code).toBe("exact_repeat_unchanged_state");
    }
  });

  it("separates unrelated exogenous noise across 3 actions from action-controllable variables and frame invariants", () => {
    const env = buildNoiseEnv();
    const tracker = new CausalVariableTracker();

    const s0 = ingestEnvironmentView({ environment: env, view: makeView({ clock: "00", status: "off", badge: "0" }), viewSequence: 0 });
    const s1 = ingestEnvironmentView({ environment: env, view: makeView({ clock: "01", status: "on", badge: "1" }), previous: s0 });
    const s2 = ingestEnvironmentView({ environment: env, view: makeView({ clock: "02", status: "on", badge: "1" }), previous: s1 });
    const s3 = ingestEnvironmentView({ environment: env, view: makeView({ clock: "03", status: "on", badge: "1" }), previous: s2 });

    const clockNodeId = [...s0.nodes.values()].find((n) => n.attributes.label === "Clock")!.nodeId;
    const ctrlNodeId = [...s0.nodes.values()].find((n) => n.attributes.label === "Switch")!.nodeId;

    tracker.observeTransition(s0, s1, { actionId: "toggle", targetNodeId: ctrlNodeId, safety: "reversible", stepIndex: 0 });
    tracker.observeTransition(s1, s2, { actionId: "filter", targetNodeId: ctrlNodeId, safety: "reversible", stepIndex: 1 });
    tracker.observeTransition(s2, s3, { actionId: "sort", targetNodeId: ctrlNodeId, safety: "reversible", stepIndex: 2 });

    expect(tracker.isNoiseConfirmed(nodeAttrVariableKey(clockNodeId, "clockText"))).toBe(true);
    expect(tracker.isNoiseConfirmed(nodeAttrVariableKey(ctrlNodeId, "status"))).toBe(false);
    expect(tracker.getControllableVariables("toggle")).toContain(nodeAttrVariableKey(ctrlNodeId, "status"));
    expect(tracker.getFrameInvariants("filter")).toContain(nodeAttrVariableKey(ctrlNodeId, "status"));
    expect(tracker.getFrameInvariants("sort")).toContain(nodeAttrVariableKey(ctrlNodeId, "badge"));
  });

  it("excludes churning exogenous nodes from stable signatures and decays/resets noise flags on unchanged steps or expectation mismatch", () => {
    const env = buildNoiseEnv();
    const tracker = new CausalVariableTracker();

    const s0 = ingestEnvironmentView({ environment: env, view: makeView({ clock: "00", includeTickerNode: false }), viewSequence: 0 });
    const s1 = ingestEnvironmentView({ environment: env, view: makeView({ clock: "01", includeTickerNode: true }), previous: s0 });
    const s2 = ingestEnvironmentView({ environment: env, view: makeView({ clock: "02", includeTickerNode: false }), previous: s1 });
    const s3 = ingestEnvironmentView({ environment: env, view: makeView({ clock: "03", includeTickerNode: true }), previous: s2 });

    const clockNodeId = [...s0.nodes.values()].find((n) => n.attributes.label === "Clock")!.nodeId;
    const tickerNodeId = [...s1.nodes.values()].find((n) => n.attributes.label === "Ticker")!.nodeId;
    const clockKey = nodeAttrVariableKey(clockNodeId, "clockText");
    const tickerKey = nodePresenceVariableKey(tickerNodeId);

    tracker.observeTransition(s0, s1, { actionId: "read", targetNodeId: clockNodeId, safety: "read_only", stepIndex: 0 });
    tracker.observeTransition(s1, s2, { actionId: "read", targetNodeId: clockNodeId, safety: "read_only", stepIndex: 1 });
    expect(tracker.isNoiseConfirmed(tickerKey)).toBe(true);
    expect(tracker.isNoiseConfirmed(clockKey)).toBe(true);
    expect(computeStableStateSignature(s3, tracker)).toBe(computeStableStateSignature(s2, tracker));

    // Expectation mismatch immediately resets noise flag on clockKey.
    const prevVersion = tracker.noiseVersion;
    tracker.recordExpectationMismatch([clockKey]);
    expect(tracker.isNoiseConfirmed(clockKey)).toBe(false);
    expect(tracker.getVariable(clockKey)?.resetCount).toBe(1);
    expect(tracker.noiseVersion).toBeGreaterThan(prevVersion);

    // Stopping a churning ticker causes confidence decay until unconfirmed.
    const stillView = makeView({ clock: "03", includeTickerNode: true });
    let prev = s3;
    for (let step = 2; step < 9; step += 1) {
      const next = ingestEnvironmentView({ environment: env, view: stillView, previous: prev });
      tracker.observeTransition(prev, next, { actionId: "filter", safety: "reversible", stepIndex: step });
      prev = next;
    }
    expect(tracker.isNoiseConfirmed(tickerKey)).toBe(false);
  });

  it("stops repeat execution in runSymbolicFluxNode when only an exogenous clock ticks across steps", async () => {
    const env = buildNoiseEnv();
    const packPayload: KnowledgePackDigestInput = {
      schemaVersion: "1.0.0",
      id: "causal-vars.empty-l2",
      version: "0.1.0",
      name: "Empty L2",
      layer: "l2_environment",
      dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id],
      facts: [],
      lexicon: [],
      rules: []
    };
    const kb = compileKnowledgeBase(
      [FLUXIQ_GLOBAL_MODEL_V0, { ...packPayload, digest: computeKnowledgePackDigest(packPayload) }],
      env
    );

    let tick = 0;
    let dispatches = 0;
    const outcome = await runSymbolicFluxNode({
      environment: env,
      kb,
      options: { reasoner: "symbolic", offlineEngine: false, teacherOnGap: "off" },
      goal: {
        id: "unreachable",
        kind: "achieve_facts",
        facts: [{ atom: { predicate: "view_context", args: [{ kind: "literal", value: "done" }] } }]
      },
      getView: () => makeView({ clock: `10:00:0${String(tick)}`, status: "off" }),
      decideStep: ({ workingMemory }) => {
        const ctrlNode = [...workingMemory.nodes.values()].find((n) => n.attributes.label === "Switch")!;
        return {
          status: "act",
          action: {
            action: dispatches < 2 ? "read" : "toggle",
            targetNodeId: ctrlNode.nodeId,
            params: {},
            safety: dispatches < 2 ? "read_only" : "reversible",
            requiresPermission: false,
            actionKey: `${dispatches < 2 ? "read" : "toggle"}::${ctrlNode.nodeId}`
          },
          goalEvaluation: { truth: "false", details: "still running" },
          proofTree: {
            id: `pt_${String(dispatches)}`,
            stepIndex: workingMemory.stepIndex,
            snapshotId: workingMemory.snapshotId,
            modelDigest: "d",
            decidedAtMs: 0,
            goalId: "unreachable",
            derivation: [],
            runnerUps: []
          }
        };
      },
      dispatch: () => {
        dispatches += 1;
        tick += 1;
        return { ok: true, view: makeView({ clock: `10:00:0${String(tick)}`, status: "off" }) };
      }
    });

    expect(outcome.status).toBe("failed");
    expect(outcome.endingCode).toBe("exact_repeat_unchanged_state");
    // Step 0 read (clock conf 0.55), step 1 read (clock confirmed -> stable sig unchanged),
    // step 2 toggle (records stable before==after), step 3 toggle refused immediately.
    expect(dispatches).toBe(3);
  });
});
