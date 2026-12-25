import { describe, expect, it, vi } from "vitest";
import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
import type {
  ConditionClause,
  FactAtom,
  FactTerm,
  GoalSpec,
  KnowledgePack,
  KnowledgePackDigestInput
} from "@fluxiq/contracts/connections";
import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";
import type { Environment, EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { runSymbolicFluxNode } from "../../adapter/index.ts";
import type { SymbolicFluxNodeTraceRecording } from "../../adapter/index.ts";
import {
  compileSymbolicTraceToFlow,
  createSymbolicStepIdentityRecord,
  verifyCompiledFlowOffline
} from "../../flow-compiler/index.ts";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { groundAttributeText } from "../../grounding/index.ts";
import { runStratifiedInference } from "../../inference/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";
import {
  DEFAULT_MAX_CONSECUTIVE_NO_PROGRESS_PROBES,
  selectSafeProbeCandidate
} from "../index.ts";

function lit(value: string | number | boolean | null): FactTerm {
  return { kind: "literal", value };
}

function atom(predicate: string, ...args: FactTerm[]): FactAtom {
  return { predicate, args };
}

function clause(factAtom: FactAtom, expectedTruth?: "true" | "false" | "unknown"): ConditionClause {
  return expectedTruth !== undefined ? { atom: factAtom, expectedTruth } : { atom: factAtom };
}

function createHardenedProbeEnv(): Environment {
  return defineEnvironment({
    id: "iter3-probe-env",
    title: "Iteration 3 Probe Environment",
    runtime: "iter3-probe",
    attributes: {
      role: { weight: 3, compare: "exact" },
      kind: { weight: 2, compare: "exact" },
      label: { weight: 4, compare: "text" },
      text: { weight: 2, compare: "text" },
      rowCount: { state: true },
      disabled: { state: true, modelFormat: "flag" },
      hidden: { state: true, modelFormat: "flag" }
    },
    identity: { idFrom: ["role", "kind", "label"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
    actions: {
      hover: {
        description: "Hover over a node to reveal transient controls.",
        params: z.object({ target: environmentNodeId() }),
        returns: "view",
        explorable: true
      },
      read: {
        description: "Read text from a single node.",
        params: z.object({ target: environmentNodeId().optional() }),
        returns: "data",
        offeredOn: "shown",
        explorable: true
      },
      read_list: {
        description: "Read structured rows from a collection.",
        params: z.object({ target: environmentNodeId() }),
        returns: "data",
        reads: ["label", "text"],
        explorable: true,
        repeatable: true
      },
      activate: {
        description: "Activate an interactive control.",
        params: z.object({ target: environmentNodeId() }),
        returns: "view",
        explorable: true
      }
    },
    guidance: { instructions: "Probe relevant interactive controls safely." },
    words: { view: "screen", node: "item" }
  });
}

function buildEmptyL2Pack(): KnowledgePack {
  const payload: KnowledgePackDigestInput = {
    schemaVersion: "1.0.0",
    id: "iter3.empty-l2",
    version: "0.1.0",
    name: "Iteration 3 Empty L2",
    layer: "l2_environment",
    dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id],
    facts: [],
    lexicon: [],
    rules: []
  };
  return { ...payload, digest: computeKnowledgePackDigest(payload) };
}

function buildVerifyOfflineCallback(env: Environment) {
  return (recordings: readonly SymbolicFluxNodeTraceRecording[]) => {
    const views: EnvironmentView[] = [];
    const dataReturnedByStep: Record<number, unknown> = {};
    const steps = recordings.map((rec, idx) => {
      if (rec.stepIndex !== idx) {
        throw new Error(`Expected dense stepIndex ${String(idx)}, got ${String(rec.stepIndex)}`);
      }
      if (idx === 0) views.push(rec.beforeView);
      else if (rec.beforeStateSignature !== recordings[idx - 1]!.afterStateSignature) {
        throw new Error(`Continuity broken before step ${String(idx)}`);
      }
      views.push(rec.afterView);
      if (rec.dispatchResult.data !== undefined) {
        dataReturnedByStep[idx] = rec.dispatchResult.data;
      }
      const targetIdentityRecord =
        rec.action.targetNodeId !== undefined && rec.action.targetNodeAttributes !== undefined
          ? createSymbolicStepIdentityRecord(env, {
              ref: "",
              attributes: rec.action.targetNodeAttributes as Record<string, string | number | boolean>
            })
          : undefined;
      return {
        stepIndex: idx,
        action: rec.action.action,
        ...(targetIdentityRecord !== undefined ? { targetIdentityRecord } : {}),
        paramsWithoutSecrets: rec.action.params,
        safety: rec.action.safety,
        expectedDiff: rec.diff,
        beforeViewSignature: rec.beforeStateSignature,
        afterViewSignature: rec.afterStateSignature
      };
    });

    const compiled = compileSymbolicTraceToFlow({
      flowId: "iter3-probe-flow",
      name: "Iteration 3 Probe Flow",
      environment: env,
      steps
    });
    const verified = verifyCompiledFlowOffline({
      flow: compiled,
      recordings: [
        {
          recordingId: "probe_rec",
          views,
          ...(Object.keys(dataReturnedByStep).length > 0
            ? { dataReturnedByStep: dataReturnedByStep as Record<number, string> }
            : {})
        }
      ],
      environment: env
    });
    return {
      ok: verified.ok,
      checkedSteps: verified.stepsVerified,
      ...(verified.ok
        ? { summary: `Verified ${String(verified.stepsVerified)} step(s) offline.` }
        : { reason: verified.issues.map((i) => `${i.code}: ${i.message}`).join("; ") })
    };
  };
}

describe("safe_probe non-fatal recovery and boilerplate read-storm prevention", () => {
  it("treats failing hover safe_probe as non-fatal, does not repeat it, preserves dense recordings, and achieves via next probe", async () => {
    const env = createHardenedProbeEnv();
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, buildEmptyL2Pack()], env);

    const startView: EnvironmentView = {
      settled: true,
      context: { screen: "search_home" },
      nodes: [
        {
          // Matches full goal target phrase "Open Packages" so `hover` is probed first
          // and returns ok: false, verifying non-fatal recovery via the next candidate.
          ref: "ctrl-hover-only",
          attributes: { role: "control", label: "Open Packages" },
          actions: ["hover"]
        },
        {
          ref: "ctrl-menu",
          attributes: { role: "control", label: "Packages" },
          actions: ["activate"]
        }
      ]
    };
    const resultsView: EnvironmentView = {
      settled: true,
      context: { screen: "packages_results" },
      nodes: []
    };

    const hoverFirstEnv = defineEnvironment({
      id: "iter3-hover-recovery-env",
      title: "Iteration 3 Hover Recovery Env",
      runtime: "iter3-hover",
      attributes: {
        role: { weight: 3, compare: "exact" },
        label: { weight: 4, compare: "text" },
        disabled: { state: true, modelFormat: "flag" },
        hidden: { state: true, modelFormat: "flag" }
      },
      identity: { idFrom: ["role", "label"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
      actions: {
        hover: {
          description: "Hover over a control.",
          params: z.object({ target: environmentNodeId() }),
          returns: "view",
          explorable: true
        },
        activate: {
          description: "Activate a control.",
          params: z.object({ target: environmentNodeId() }),
          returns: "view",
          explorable: true
        }
      },
      guidance: { instructions: "Operate controls safely." },
      words: { view: "screen", node: "item" }
    });
    const hoverKb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, buildEmptyL2Pack()], hoverFirstEnv);

    let currentView = startView;
    const dispatched: { readonly action: string; readonly target?: string }[] = [];

    const outcome = await runSymbolicFluxNode({
      environment: hoverFirstEnv,
      kb: hoverKb,
      options: {
        reasoner: "symbolic",
        recordings: true,
        offlineEngine: true,
        teacherOnGap: "off"
      },
      goal: {
        id: "open-packages",
        kind: "achieve_facts",
        facts: [clause(atom("view_context", lit("screen"), lit("packages_results")))],
        inputBindings: { targetLabel: "Open Packages" }
      },
      getView: () => currentView,
      dispatch: (req) => {
        dispatched.push({
          action: req.action,
          ...(req.targetRef !== undefined ? { target: req.targetRef } : {})
        });
        if (req.action === "hover") {
          // Simulate non-fatal hover failure (e.g. hover revealed nothing on live site).
          return { ok: false, error: "hover revealed nothing", view: currentView };
        }
        if (req.action === "activate" && req.targetRef === "ctrl-menu") {
          currentView = resultsView;
          return { ok: true, view: currentView };
        }
        return { ok: false, error: `unexpected action ${req.action}` };
      },
      verifyOffline: buildVerifyOfflineCallback(hoverFirstEnv)
    });

    // Must recover from non-fatal hover failure (never abort with action_dispatch_failed!)
    expect(outcome.status).toBe("achieved");
    expect(outcome.endingCode).toBe("achieved");
    expect(outcome.offline.status).toBe("verified");
    expect(dispatched).toEqual([
      { action: "hover", target: "ctrl-hover-only" },
      { action: "activate", target: "ctrl-menu" }
    ]);
    // Dense 0..N-1 recording indices verified cleanly (failed unchanged hover omitted).
    expect(outcome.recordings).toHaveLength(1);
    expect(outcome.recordings[0]?.stepIndex).toBe(0);
    expect(outcome.recordings[0]?.dispatchResult.ok).toBe(true);
  });

  it("skips 120 static boilerplate paragraphs, prioritizes primary list/controls, and bounds consecutive no-progress probes", async () => {
    const env = createHardenedProbeEnv();
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, buildEmptyL2Pack()], env);

    const paragraphNodes: EnvironmentNode[] = Array.from({ length: 120 }, (_, i) => ({
      ref: `p-${String(i).padStart(3, "0")}`,
      attributes: {
        role: i % 2 === 0 ? "paragraph" : "text",
        text: `Boilerplate footer notice clause number ${String(i)} regarding terms and conditions.`
      }
    }));

    const crowdedView: EnvironmentView = {
      settled: true,
      context: { screen: "crowded_archive" },
      nodes: [
        ...paragraphNodes,
        {
          ref: "nav-list",
          attributes: { role: "nav", label: "Navigation Menu", rowCount: 3 },
          actions: ["read_list"]
        },
        {
          ref: "sponsor-list",
          attributes: { role: "list", label: "Sponsors", rowCount: 2 },
          actions: ["read_list"]
        },
        {
          ref: "main-results",
          attributes: { role: "grid", label: "Search Results", rowCount: 20 },
          actions: ["read_list"]
        },
        {
          ref: "btn-0",
          attributes: { role: "control", label: "Filter Alpha" },
          actions: ["activate"]
        },
        {
          ref: "btn-1",
          attributes: { role: "control", label: "Filter Beta" },
          actions: ["activate"]
        },
        {
          ref: "btn-2",
          attributes: { role: "control", label: "Filter Gamma" },
          actions: ["activate"]
        },
        {
          ref: "btn-3",
          attributes: { role: "control", label: "Filter Delta" },
          actions: ["activate"]
        },
        {
          ref: "btn-4",
          attributes: { role: "control", label: "Filter Epsilon" },
          actions: ["activate"]
        },
        {
          ref: "btn-5",
          attributes: { role: "control", label: "Filter Zeta" },
          actions: ["activate"]
        },
        {
          ref: "btn-6",
          attributes: { role: "control", label: "Filter Eta" },
          actions: ["activate"]
        }
      ]
    };

    // Direct selector check: primary 20-row results grid beats 120 paragraphs, nav list, and sponsor list.
    const wm = ingestEnvironmentView({
      environment: env,
      view: crowdedView,
      lexicon: kb.lexicon,
      groundText: (input) =>
        groundAttributeText({
          nodeId: input.nodeId,
          attribute: input.attribute,
          text: input.text,
          lexicon: kb.lexicon,
          stepIndex: input.stepIndex,
          observedAtMs: input.observedAtMs
        }),
      viewSequence: 0,
      observedAtMs: 0
    });
    const inf = runStratifiedInference({ kb, workingMemory: wm });
    const extractGoal: GoalSpec = {
      id: "extract-results",
      kind: "extract_data",
      fields: ["title", "author"],
      extraction: { sourceHint: "Search Results" }
    };
    const firstProbe = selectSafeProbeCandidate({
      environment: env,
      workingMemory: wm,
      triedProbeKeys: new Set(),
      knowledgeBase: kb,
      goal: extractGoal,
      inferenceState: inf
    });
    expect(firstProbe?.action).toBe("read_list");
    expect(wm.resolveRef(firstProbe!.targetNodeId!)).toBe("main-results");

    // End-to-end bounded no-progress probe loop with teacherPort escalation.
    const probeTargets: string[] = [];
    const teacherSpy = vi.fn(() => ({
      status: "declined" as const,
      reason: "Test teacher declined after bounded probes."
    }));

    const outcome = await runSymbolicFluxNode({
      environment: env,
      kb,
      options: { reasoner: "symbolic", offlineEngine: false, teacherOnGap: "auto" },
      goal: {
        id: "unreachable-screen",
        kind: "achieve_facts",
        facts: [clause(atom("view_context", lit("screen"), lit("never_reached")))]
      },
      getView: () => crowdedView,
      dispatch: (req) => {
        probeTargets.push(`${req.action}:${String(req.targetRef ?? "")}`);
        // Return unchanged view with no useful progress for every probe.
        return { ok: true, view: crowdedView };
      },
      teacherPort: { proposeResolution: teacherSpy }
    });

    expect(outcome.status).toBe("waiting_for_person");
    // Stopped strictly at DEFAULT_MAX_CONSECUTIVE_NO_PROGRESS_PROBES (never 120+ reads!).
    expect(probeTargets).toHaveLength(DEFAULT_MAX_CONSECUTIVE_NO_PROGRESS_PROBES);
    expect(probeTargets.every((entry) => !entry.includes(":p-"))).toBe(true);
    expect(teacherSpy).toHaveBeenCalledTimes(1);
    expect(outcome.reason).toContain("no-progress probe");
  });
});
