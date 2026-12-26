import { describe, expect, it } from "vitest";
import type { GoalSpec } from "@fluxiq/contracts/connections";
import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";
import type { Environment, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { groundAttributeText } from "../../grounding/index.ts";
import { runStratifiedInference } from "../../inference/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";
import { decideNextSymbolicStep } from "../index.ts";
import { atom, clause, lit, makePack, makeTrans, v } from "./end-to-end-fixture.ts";

function createTestEnv(): Environment {
  return defineEnvironment({
    id: "soft-ranking-test-env",
    title: "Soft Target/Collection Ranking Test Env",
    runtime: "neutral",
    attributes: {
      role: { weight: 3, compare: "exact" },
      label: { weight: 4, compare: "text" },
      text: { weight: 2, compare: "text" },
      rowCount: { state: true }
    },
    identity: { idFrom: ["role", "label"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
    actions: {
      activate: {
        description: "Activate a control.",
        params: z.object({ target: environmentNodeId() }),
        returns: "view",
        explorable: true
      },
      read_list: {
        description: "Read structured rows from a collection.",
        params: z.object({ target: environmentNodeId() }),
        returns: "data",
        reads: ["label", "text"],
        explorable: true,
        repeatable: true
      }
    },
    guidance: { instructions: "Prefer strong target and data collection matches." },
    words: { view: "screen", node: "item" }
  });
}

function withProvenance(
  rule: ReturnType<typeof makeTrans>,
  overrides: {
    readonly supportCount?: number;
    readonly distinctContextCount?: number;
    readonly recencyMs?: number;
    readonly logicalCounterexampleCount?: number;
  }
): ReturnType<typeof makeTrans> {
  return {
    ...rule,
    provenance: {
      ...rule.provenance,
      ...overrides
    }
  };
}

function ingest(env: Environment, kb: ReturnType<typeof compileKnowledgeBase>, view: EnvironmentView) {
  const workingMemory = ingestEnvironmentView({
    environment: env,
    view,
    lexicon: kb.lexicon,
    groundText: (g) =>
      groundAttributeText({
        nodeId: g.nodeId,
        attribute: g.attribute,
        text: g.text,
        lexicon: g.lexicon ?? kb.lexicon,
        stepIndex: g.stepIndex,
        observedAtMs: g.observedAtMs
      }),
    viewSequence: 0,
    observedAtMs: 1_000
  });
  const inferenceState = runStratifiedInference({ kb, workingMemory });
  return { workingMemory, inferenceState };
}

describe("soft target and collection preference beyond exact totalScore ties", () => {
  it("prefers an exact achieve_facts target match over an unrelated rule with a slightly higher recency/support score", () => {
    const env = createTestEnv();
    const kb = compileKnowledgeBase(
      [
        FLUXIQ_GLOBAL_MODEL_V0,
        makePack([
          withProvenance(
            makeTrans(
              "l2.unrelated-fresher",
              [
                clause(atom("active_goal_kind", lit("achieve_facts"))),
                clause(atom("node_attr", v("ctrl", "nodeId"), lit("role"), lit("button"))),
                clause(atom("offers_action", v("ctrl", "nodeId"), lit("activate")))
              ],
              "activate",
              v("ctrl", "nodeId"),
              "read_only"
            ),
            { supportCount: 11, distinctContextCount: 5, recencyMs: 10_000 }
          ),
          withProvenance(
            makeTrans(
              "l2.exact-target-slightly-older",
              [
                clause(atom("active_goal_kind", lit("achieve_facts"))),
                clause(atom("node_attr", v("ctrl", "nodeId"), lit("role"), lit("link"))),
                clause(atom("offers_action", v("ctrl", "nodeId"), lit("activate")))
              ],
              "activate",
              v("ctrl", "nodeId"),
              "read_only"
            ),
            { supportCount: 10, distinctContextCount: 5, recencyMs: 1_000 }
          )
        ])
      ],
      env
    );
    const view: EnvironmentView = {
      settled: true,
      context: { screen: "hub" },
      nodes: [
        { ref: "btn-noise", attributes: { role: "button", label: "Dismiss Banner" }, actions: ["activate"] },
        { ref: "lnk-target", attributes: { role: "link", label: "Billing Settings" }, actions: ["activate"] }
      ]
    };
    const { workingMemory, inferenceState } = ingest(env, kb, view);
    const goal: GoalSpec = {
      id: "open-billing",
      kind: "achieve_facts",
      inputBindings: { targetSection: "Billing Settings" },
      facts: [clause(atom("view_context", lit("screen"), lit("billing")))]
    };

    const decision = decideNextSymbolicStep({ kb, environment: env, workingMemory, inferenceState, goal, nowMs: 100_000 });
    expect(decision.status).toBe("act");
    expect(workingMemory.resolveRef(decision.action!.targetNodeId!)).toBe("lnk-target");
    expect(decision.proofTree.winner?.ruleId).toBe("l2.exact-target-slightly-older");
    const outranked = decision.proofTree.runnerUps.find((r) => r.ruleId === "l2.unrelated-fresher");
    expect(outranked?.scoreBreakdown?.totalScore ?? 0).toBeGreaterThan(decision.proofTree.scoreBreakdown!.totalScore);
  });

  it("preserves logicalCounterexample penalties over strong target match bonuses", () => {
    const env = createTestEnv();
    const kb = compileKnowledgeBase(
      [
        FLUXIQ_GLOBAL_MODEL_V0,
        makePack([
          withProvenance(
            makeTrans(
              "l2.clean-fallback",
              [
                clause(atom("active_goal_kind", lit("achieve_facts"))),
                clause(atom("node_attr", v("ctrl", "nodeId"), lit("role"), lit("button"))),
                clause(atom("offers_action", v("ctrl", "nodeId"), lit("activate")))
              ],
              "activate",
              v("ctrl", "nodeId"),
              "read_only"
            ),
            { supportCount: 10, distinctContextCount: 5, recencyMs: 1_000, logicalCounterexampleCount: 0 }
          ),
          withProvenance(
            makeTrans(
              "l2.counterexample-exact-match",
              [
                clause(atom("active_goal_kind", lit("achieve_facts"))),
                clause(atom("node_attr", v("ctrl", "nodeId"), lit("role"), lit("link"))),
                clause(atom("offers_action", v("ctrl", "nodeId"), lit("activate")))
              ],
              "activate",
              v("ctrl", "nodeId"),
              "read_only"
            ),
            { supportCount: 10, distinctContextCount: 5, recencyMs: 1_000, logicalCounterexampleCount: 1 }
          )
        ])
      ],
      env
    );
    const view: EnvironmentView = {
      settled: true,
      context: { screen: "hub" },
      nodes: [
        { ref: "btn-clean", attributes: { role: "button", label: "Continue" }, actions: ["activate"] },
        { ref: "lnk-bad", attributes: { role: "link", label: "Billing Settings" }, actions: ["activate"] }
      ]
    };
    const { workingMemory, inferenceState } = ingest(env, kb, view);
    const goal: GoalSpec = {
      id: "open-billing",
      kind: "achieve_facts",
      inputBindings: { targetSection: "Billing Settings" },
      facts: [clause(atom("view_context", lit("screen"), lit("billing")))]
    };

    const decision = decideNextSymbolicStep({ kb, environment: env, workingMemory, inferenceState, goal, nowMs: 1_000 });
    expect(decision.status).toBe("act");
    expect(workingMemory.resolveRef(decision.action!.targetNodeId!)).toBe("btn-clean");
    expect(decision.proofTree.winner?.ruleId).toBe("l2.clean-fallback");
  });

  it("prefers a primary data grid matching requested fields over a tiny nav list with a slightly higher recency/support score", () => {
    const env = createTestEnv();
    const kb = compileKnowledgeBase(
      [
        FLUXIQ_GLOBAL_MODEL_V0,
        makePack([
          withProvenance(
            makeTrans(
              "l2.read-nav-slightly-fresher",
              [
                clause(atom("active_goal_kind", lit("extract_data"))),
                clause(atom("node_attr", v("list", "nodeId"), lit("role"), lit("nav"))),
                clause(atom("offers_action", v("list", "nodeId"), lit("read_list")))
              ],
              "read_list",
              v("list", "nodeId"),
              "read_only"
            ),
            { supportCount: 11, distinctContextCount: 5, recencyMs: 10_000 }
          ),
          withProvenance(
            makeTrans(
              "l2.read-grid-slightly-older",
              [
                clause(atom("active_goal_kind", lit("extract_data"))),
                clause(atom("node_attr", v("list", "nodeId"), lit("role"), lit("grid"))),
                clause(atom("offers_action", v("list", "nodeId"), lit("read_list")))
              ],
              "read_list",
              v("list", "nodeId"),
              "read_only"
            ),
            { supportCount: 10, distinctContextCount: 5, recencyMs: 1_000 }
          )
        ])
      ],
      env
    );
    const view: EnvironmentView = {
      settled: true,
      context: { screen: "directory" },
      nodes: [
        { ref: "nav-links", attributes: { role: "nav", label: "Navigation", rowCount: 2 }, actions: ["read_list"] },
        { ref: "data-grid", attributes: { role: "grid", label: "Title Author Price Rating", rowCount: 25 }, actions: ["read_list"] }
      ]
    };
    const { workingMemory, inferenceState } = ingest(env, kb, view);
    const goal: GoalSpec = {
      id: "extract-books",
      kind: "extract_data",
      fields: ["title", "author", "price", "rating"]
    };

    const decision = decideNextSymbolicStep({ kb, environment: env, workingMemory, inferenceState, goal, nowMs: 100_000 });
    expect(decision.status).toBe("act");
    expect(workingMemory.resolveRef(decision.action!.targetNodeId!)).toBe("data-grid");
    expect(decision.proofTree.winner?.ruleId).toBe("l2.read-grid-slightly-older");
    const outranked = decision.proofTree.runnerUps.find((r) => r.ruleId === "l2.read-nav-slightly-fresher");
    expect(outranked?.scoreBreakdown?.totalScore ?? 0).toBeGreaterThan(decision.proofTree.scoreBreakdown!.totalScore);
  });
});
