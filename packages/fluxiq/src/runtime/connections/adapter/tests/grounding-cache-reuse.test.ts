import { describe, expect, it, vi } from "vitest";
import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
import type { KnowledgePack } from "@fluxiq/contracts/connections";
import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { SHARED_BENCHMARK_ENVIRONMENT } from "../../benchmarks/index.ts";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";

const groundCalls: string[] = [];

vi.mock("../../grounding/index.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../grounding/index.ts")>();
  return {
    ...actual,
    groundAttributeText: (input: Parameters<typeof actual.groundAttributeText>[0]) => {
      groundCalls.push(`${input.stepIndex}:${input.attribute}:${input.text}`);
      return actual.groundAttributeText(input);
    }
  };
});

const { runSymbolicFluxNode } = await import("../index.ts");

function makePack(): KnowledgePack {
  const base = {
    schemaVersion: "1.0.0" as const,
    id: "test.driver.grounding-cache",
    version: "0.1.0",
    name: "Driver Grounding Cache Pack",
    layer: "l2_environment" as const,
    dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id],
    facts: [],
    lexicon: [
      {
        id: "l2.lex.advance",
        concept: "advance",
        surfaceForms: ["advance"],
        polarity: "positive" as const,
        partOfSpeech: "verb" as const,
        layer: "l2_environment" as const,
        evidenceGrade: "linguistic_hypothesis" as const,
        matchWeight: 1,
        source: "test"
      }
    ],
    rules: []
  };
  return { ...base, digest: computeKnowledgePackDigest(base) };
}

function makeView(bannerText: string): EnvironmentView {
  const stableNodes: EnvironmentNode[] = Array.from({ length: 10 }, (_, idx) => ({
    ref: `stable-${idx}`,
    attributes: { role: "item", label: `Stable Entry ${idx}` },
    actions: ["read"]
  }));
  return {
    settled: true,
    nodes: [
      ...stableNodes,
      {
        ref: "dynamic-banner",
        attributes: { role: "status", label: bannerText },
        actions: ["activate"]
      }
    ]
  };
}

describe("adapter/driver session-scoped groundingCache reuse", () => {
  it("avoids re-grounding unchanged node attributes across steps inside runSymbolicFluxNode", async () => {
    groundCalls.length = 0;
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, makePack()], SHARED_BENCHMARK_ENVIRONMENT);
    let currentView = makeView("Step zero banner");
    let stepCalls = 0;

    const outcome = await runSymbolicFluxNode({
      environment: SHARED_BENCHMARK_ENVIRONMENT,
      kb,
      goal: { id: "g-cache", kind: "achieve_facts", facts: [] },
      options: { offlineEngine: false, recordings: false },
      getView: async () => currentView,
      dispatch: async () => {
        currentView = makeView("Step one banner");
        return { ok: true, view: currentView };
      },
      decideStep: ({ workingMemory }) => {
        stepCalls += 1;
        if (stepCalls === 1) {
          const targetNodeId = [...workingMemory.nodes.keys()].find(
            (id) => workingMemory.resolveRef(id) === "dynamic-banner"
          );
          return {
            status: "act",
            action: {
              action: "activate",
              ...(targetNodeId !== undefined ? { targetNodeId } : {}),
              params: {},
              safety: "read_only",
              requiresPermission: false,
              actionKey: "activate:dynamic-banner"
            },
            goalEvaluation: {
              truth: "unknown",
              satisfiedCount: 0,
              totalCount: 1,
              details: "advance"
            },
            proofTree: {
              id: "pt-1",
              stepIndex: 0,
              snapshotId: "snap-0",
              modelDigest: "digest-0",
              decidedAtMs: 0,
              goalId: "g-cache",
              derivation: [],
              runnerUps: []
            }
          };
        }
        return {
          status: "achieved",
          goalEvaluation: {
            truth: "true",
            satisfiedCount: 1,
            totalCount: 1,
            details: "done"
          },
          proofTree: {
            id: "pt-2",
            stepIndex: 1,
            snapshotId: "snap-1",
            modelDigest: "digest-0",
            decidedAtMs: 1_000,
            goalId: "g-cache",
            derivation: [],
            runnerUps: []
          }
        };
      }
    });

    expect(outcome.status).toBe("achieved");
    const step0Calls = groundCalls.filter((entry) => entry.startsWith("0:"));
    const step1Calls = groundCalls.filter((entry) => entry.startsWith("1:"));
    expect(step0Calls.length).toBeGreaterThanOrEqual(11);
    // Only the changed banner label re-grounds on step 1; all 10 stable entries hit the session cache.
    expect(step1Calls).toEqual(["1:label:Step one banner"]);
  });
});
