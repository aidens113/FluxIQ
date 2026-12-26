import { describe, expect, it } from "vitest";
import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
import type {
  KnowledgePack,
  KnowledgePackDigestInput,
  TransitionRule
} from "@fluxiq/contracts/connections";
import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";
import {
  buildHypothesisSpace,
  MAX_INFO_GAIN_HYPOTHESES,
  NOVEL_HYPOTHESIS_ID,
  rankSafeProbesByInfoGain,
  selectSafeProbeCandidate
} from "../index.ts";
import type { InfoGainProbeInputEntry, ProbeHypothesis } from "../index.ts";

function buildEnv() {
  return defineEnvironment({
    id: "infogain-env",
    title: "Info Gain Test Env",
    runtime: "infogain-env",
    attributes: {
      role: { weight: 3, compare: "exact" },
      label: { weight: 4, compare: "text" },
      rowCount: { state: true }
    },
    identity: { idFrom: ["role", "label"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
    actions: {
      inspect: {
        description: "Inspect a control or section without side effects.",
        params: z.object({ target: environmentNodeId() }),
        returns: "data",
        explorable: true
      },
      activate: {
        description: "Activate a reversible control.",
        params: z.object({ target: environmentNodeId() }),
        returns: "view",
        explorable: true
      },
      commit: {
        description: "Lasting commit action.",
        params: z.object({ target: environmentNodeId() }),
        returns: "view",
        lasting: "send"
      }
    },
    guidance: { instructions: "Probe safely with maximal information gain." },
    words: { view: "screen", node: "item" }
  });
}

function makeRule(id: string, action: string, concept: string, supportCount = 5): TransitionRule {
  return {
    kind: "transition",
    id,
    name: `${id} ${concept}`,
    layer: "l2_environment",
    evidenceGrade: "validated",
    provenance: {
      supportCount,
      distinctContextCount: 2,
      logicalCounterexampleCount: 0,
      environmentFaultCount: 0,
      specificity: 1,
      recencyMs: 1_000,
      linguisticMatchStrength: 1,
      supportIds: [id],
      logicalCounterexampleIds: [],
      source: id
    },
    when: [
      {
        atom: {
          predicate: "node_attr",
          args: [
            { kind: "variable", name: "n", valueType: "nodeId" },
            { kind: "literal", value: "label" },
            { kind: "literal", value: concept }
          ]
        }
      }
    ],
    do: { action, target: { kind: "variable", name: "n", valueType: "nodeId" } },
    expect: [],
    safety: action === "inspect" ? "read_only" : "reversible",
    enabled: true
  };
}

describe("Bayesian info-gain probing (rankSafeProbesByInfoGain)", () => {
  it("picks the maximal 50/50 bisection probe over a narrow singleton probe and a low-info decoy", () => {
    const env = buildEnv();
    const view: EnvironmentView = {
      settled: true,
      nodes: [
        { ref: "decoy", attributes: { role: "control", label: "Footer Copyright" }, actions: ["activate"] },
        { ref: "narrow", attributes: { role: "control", label: "alpha" }, actions: ["activate"] },
        { ref: "bisect", attributes: { role: "control", label: "alpha beta" }, actions: ["activate"] }
      ]
    };
    const wm = ingestEnvironmentView({ environment: env, view, viewSequence: 0 });
    const nodeByRef = (ref: string) => [...wm.nodes.values()].find((n) => wm.resolveRef(n.nodeId) === ref)!;

    const decoyId = nodeByRef("decoy").nodeId;
    const narrowId = nodeByRef("narrow").nodeId;
    const bisectId = nodeByRef("bisect").nodeId;

    const candidates: InfoGainProbeInputEntry[] = [
      {
        goalScore: 2,
        isReadOnly: false,
        candidate: { action: "activate", targetNodeId: decoyId, params: {}, safety: "reversible", actionKey: `activate::${decoyId}`, probeKey: `p_decoy`, rationale: "decoy" }
      },
      {
        goalScore: 2,
        isReadOnly: false,
        candidate: { action: "activate", targetNodeId: narrowId, params: {}, safety: "reversible", actionKey: `activate::${narrowId}`, probeKey: `p_narrow`, rationale: "narrow" }
      },
      {
        goalScore: 2,
        isReadOnly: false,
        candidate: { action: "activate", targetNodeId: bisectId, params: {}, safety: "reversible", actionKey: `activate::${bisectId}`, probeKey: `p_bisect`, rationale: "bisect" }
      }
    ];

    const hypotheses: ProbeHypothesis[] = [
      { id: "h1", source: "rule", prior: 0.22, actions: ["activate"], concepts: ["alpha"], roleHints: [], expectsData: false, expectsStateDiff: true },
      { id: "h2", source: "rule", prior: 0.22, actions: ["activate"], concepts: ["beta"], roleHints: [], expectsData: false, expectsStateDiff: true },
      { id: "h3", source: "rule", prior: 0.22, actions: ["activate"], concepts: ["gamma"], roleHints: [], expectsData: false, expectsStateDiff: true },
      { id: "h4", source: "rule", prior: 0.22, actions: ["activate"], concepts: ["delta"], roleHints: [], expectsData: false, expectsStateDiff: true },
      { id: NOVEL_HYPOTHESIS_ID, source: "novel", prior: 0.12, actions: [], concepts: [], roleHints: [], expectsData: false, expectsStateDiff: true }
    ];

    const ranked = rankSafeProbesByInfoGain({
      environment: env,
      workingMemory: wm,
      candidates,
      hypotheses
    });

    expect(ranked).toHaveLength(3);
    expect(ranked[0]?.candidate.targetNodeId).toBe(bisectId);
    expect(ranked[1]?.candidate.targetNodeId).toBe(narrowId);
    expect(ranked[2]?.candidate.targetNodeId).toBe(decoyId);
    expect(ranked[0]!.eigBits).toBeGreaterThan(ranked[1]!.eigBits);
    expect(ranked[1]!.eigBits).toBeGreaterThan(ranked[2]!.eigBits);
  });

  it("bounds hypothesis space at K <= 16 plus explicit catch-all h_novel with normalized priors", () => {
    const env = buildEnv();
    const rules = Array.from({ length: 24 }, (_, idx) =>
      makeRule(`r_${String(idx)}`, "activate", `concept_${String(idx)}`, 24 - idx)
    );
    const payload: KnowledgePackDigestInput = {
      schemaVersion: "1.0.0",
      id: "infogain.many-rules",
      version: "0.1.0",
      name: "Many Rules Pack",
      layer: "l2_environment",
      dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id],
      facts: [],
      lexicon: [],
      rules
    };
    const pack: KnowledgePack = { ...payload, digest: computeKnowledgePackDigest(payload) };
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, pack], env);

    const view: EnvironmentView = {
      settled: true,
      nodes: [{ ref: "n1", attributes: { role: "control", label: "concept_0" }, actions: ["activate"] }]
    };
    const wm = ingestEnvironmentView({ environment: env, view, viewSequence: 0 });
    const nodeId = [...wm.nodes.values()][0]!.nodeId;

    const hypotheses = buildHypothesisSpace({
      environment: env,
      workingMemory: wm,
      knowledgeBase: kb,
      candidates: [
        {
          goalScore: 1,
          isReadOnly: false,
          candidate: { action: "activate", targetNodeId: nodeId, params: {}, safety: "reversible", actionKey: `activate::${nodeId}`, probeKey: "p1", rationale: "r" }
        }
      ]
    });

    expect(hypotheses).toHaveLength(MAX_INFO_GAIN_HYPOTHESES + 1);
    expect(hypotheses.some((h) => h.id === NOVEL_HYPOTHESIS_ID && h.source === "novel")).toBe(true);
    const sum = hypotheses.reduce((acc, h) => acc + h.prior, 0);
    expect(sum).toBeCloseTo(1.0, 10);
  });

  it("never ranks lasting candidates, prefers read_only on equal EIG, and falls back to deterministic tie-breaking with zero EIG", () => {
    const env = buildEnv();
    const view: EnvironmentView = {
      settled: true,
      nodes: [
        { ref: "a", attributes: { role: "control", label: "Option A" }, actions: ["inspect", "activate", "commit"] },
        { ref: "b", attributes: { role: "control", label: "Option B" }, actions: ["inspect"] }
      ]
    };
    const wm = ingestEnvironmentView({ environment: env, view, viewSequence: 0 });
    const aId = [...wm.nodes.values()].find((n) => wm.resolveRef(n.nodeId) === "a")!.nodeId;
    const bId = [...wm.nodes.values()].find((n) => wm.resolveRef(n.nodeId) === "b")!.nodeId;

    const candidates: InfoGainProbeInputEntry[] = [
      {
        goalScore: 100,
        isReadOnly: false,
        candidate: { action: "commit", targetNodeId: aId, params: {}, safety: "lasting", actionKey: `commit::${aId}`, probeKey: "p_lasting", rationale: "unsafe" }
      },
      {
        goalScore: 5,
        isReadOnly: false,
        candidate: { action: "activate", targetNodeId: aId, params: {}, safety: "reversible", actionKey: `activate::${aId}`, probeKey: "p_rev", rationale: "rev" }
      },
      {
        goalScore: 5,
        isReadOnly: true,
        candidate: { action: "inspect", targetNodeId: aId, params: {}, safety: "read_only", actionKey: `inspect::${aId}`, probeKey: "p_ro_a", rationale: "ro" }
      },
      {
        goalScore: 9,
        isReadOnly: true,
        candidate: { action: "inspect", targetNodeId: bId, params: {}, safety: "read_only", actionKey: `inspect::${bId}`, probeKey: "p_ro_b", rationale: "ro" }
      }
    ];

    const zeroHypotheses: ProbeHypothesis[] = [
      { id: NOVEL_HYPOTHESIS_ID, source: "novel", prior: 1.0, actions: [], concepts: [], roleHints: [], expectsData: false, expectsStateDiff: true }
    ];
    const fallbackRanked = rankSafeProbesByInfoGain({
      environment: env,
      workingMemory: wm,
      candidates,
      hypotheses: zeroHypotheses
    });
    expect(fallbackRanked.every((r) => r.candidate.safety !== "lasting")).toBe(true);
    expect(fallbackRanked.map((r) => r.candidate.probeKey)).toEqual(["p_ro_b", "p_ro_a", "p_rev"]);

    // Equal EIG with read_only vs reversible favors read_only due to lower cost (1.0 vs 1.5).
    const symmetricHypotheses: ProbeHypothesis[] = [
      { id: "h_ro", source: "rule", prior: 0.45, actions: ["inspect"], concepts: ["option"], roleHints: [], expectsData: true, expectsStateDiff: false },
      { id: "h_rev", source: "rule", prior: 0.45, actions: ["activate"], concepts: ["option"], roleHints: [], expectsData: false, expectsStateDiff: true },
      { id: NOVEL_HYPOTHESIS_ID, source: "novel", prior: 0.1, actions: [], concepts: [], roleHints: [], expectsData: false, expectsStateDiff: true }
    ];
    const costRanked = rankSafeProbesByInfoGain({
      environment: env,
      workingMemory: wm,
      candidates: candidates.filter((c) => c.candidate.probeKey === "p_rev" || c.candidate.probeKey === "p_ro_a"),
      hypotheses: symmetricHypotheses
    });
    expect(costRanked[0]?.candidate.probeKey).toBe("p_ro_a");
    expect(costRanked[0]!.eigPerCost).toBeGreaterThan(costRanked[1]!.eigPerCost);
  });

  it("integrates into selectSafeProbeCandidate to favor maximal-bisection safe probe over decoy", () => {
    const env = buildEnv();
    const payload: KnowledgePackDigestInput = {
      schemaVersion: "1.0.0",
      id: "infogain.select-integration",
      version: "0.1.0",
      name: "Select Integration Pack",
      layer: "l2_environment",
      dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id],
      facts: [],
      lexicon: [],
      rules: [
        makeRule("r_alpha", "activate", "alpha", 5),
        makeRule("r_beta", "activate", "beta", 5),
        makeRule("r_gamma", "activate", "gamma", 5),
        makeRule("r_delta", "activate", "delta", 5)
      ]
    };
    const pack: KnowledgePack = { ...payload, digest: computeKnowledgePackDigest(payload) };
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, pack], env);

    const view: EnvironmentView = {
      settled: true,
      nodes: [
        { ref: "decoy", attributes: { role: "control", label: "Banner Notice" }, actions: ["activate"] },
        { ref: "single", attributes: { role: "control", label: "alpha" }, actions: ["activate"] },
        { ref: "pair", attributes: { role: "control", label: "alpha beta" }, actions: ["activate"] }
      ]
    };
    const wm = ingestEnvironmentView({ environment: env, view, viewSequence: 0 });
    const picked = selectSafeProbeCandidate({
      environment: env,
      workingMemory: wm,
      triedProbeKeys: new Set(),
      knowledgeBase: kb,
      goal: {
        id: "g_ambig",
        kind: "achieve_facts",
        facts: [{ atom: { predicate: "view_context", args: [{ kind: "literal", value: "ready" }] } }]
      }
    });
    expect(picked).toBeDefined();
    expect(wm.resolveRef(picked!.targetNodeId!)).toBe("pair");
    expect(picked!.safety).not.toBe("lasting");
  });
});
