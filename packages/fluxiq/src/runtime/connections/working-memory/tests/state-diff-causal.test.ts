import { describe, expect, it } from "vitest";
import { symbolicObservationSchema } from "@fluxiq/contracts/connections";
import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { evaluateConditionClauses, runStratifiedInference } from "../../inference/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import {
  buildCausalDiffObservations,
  computeViewStateDiff,
  ingestEnvironmentView
} from "../index.ts";

function buildTestEnvironment() {
  return defineEnvironment({
    id: "causal-diff-env",
    title: "Causal Diff Test Env",
    runtime: "causal-diff-env",
    attributes: {
      role: { weight: 3 },
      label: { weight: 4 },
      status: { state: true },
      count: { state: true },
      meta: { state: true }
    },
    identity: {
      idFrom: ["role", "label"]
    },
    actions: {
      toggle: {
        description: "Toggle item state.",
        params: z.object({ target: environmentNodeId() })
      }
    },
    guidance: {
      instructions: "Inspect causal state diffs."
    }
  });
}

describe("working-memory buildCausalDiffObservations", () => {
  it("emits schema-valid appeared_node, disappeared_node, and changed_attr observations in canonical order", () => {
    const environment = buildTestEnvironment();
    const beforeView: EnvironmentView = {
      settled: true,
      nodes: [
        {
          ref: "ref-keep",
          attributes: { role: "row", label: "Item-A", status: "idle", count: 1, meta: { b: "2", a: "1" } },
          actions: ["toggle"]
        },
        {
          ref: "ref-gone",
          attributes: { role: "row", label: "Item-B", status: "pending" },
          actions: ["toggle"]
        }
      ]
    };
    const afterView: EnvironmentView = {
      settled: true,
      nodes: [
        {
          ref: "ref-keep-2",
          attributes: { role: "row", label: "Item-A", status: "active", count: 2, meta: { a: "1", b: "3" } },
          actions: ["toggle"]
        },
        {
          ref: "ref-new",
          attributes: { role: "banner", label: "Updated" },
          actions: []
        }
      ]
    };

    const beforeState = ingestEnvironmentView({ environment, view: beforeView, viewSequence: 0, observedAtMs: 100 });
    const afterState = ingestEnvironmentView({
      environment,
      view: afterView,
      previous: beforeState,
      observedAtMs: 250
    });
    const diff = computeViewStateDiff(beforeState, afterState, undefined, { actionId: "toggle", recordedAtMs: 250 });

    const causalObs = buildCausalDiffObservations(diff, afterState.stepIndex, afterState.observedAtMs);
    for (const obs of causalObs) {
      expect(() => symbolicObservationSchema.parse(obs)).not.toThrow();
      expect(obs.truth).toBe("true");
      expect(obs.stepIndex).toBe(1);
      expect(obs.observedAtMs).toBe(250);
      expect(obs.source).toBe("working_memory.state_diff");
      expect(obs.evidenceGrade).toBe("observed_fact");
    }

    const appeared = causalObs.filter((obs) => obs.predicate === "appeared_node");
    const disappeared = causalObs.filter((obs) => obs.predicate === "disappeared_node");
    const changed = causalObs.filter((obs) => obs.predicate === "changed_attr");

    expect(appeared).toHaveLength(1);
    expect(appeared[0]?.args).toEqual([{ kind: "nodeId", nodeId: diff.nodesAdded[0]! }]);
    expect(disappeared).toHaveLength(1);
    expect(disappeared[0]?.args).toEqual([{ kind: "nodeId", nodeId: diff.nodesRemoved[0]! }]);
    expect(changed.map((obs) => obs.args[1])).toEqual([
      { kind: "literal", value: "count" },
      { kind: "literal", value: "meta" },
      { kind: "literal", value: "status" }
    ]);
    expect(changed[0]?.args.slice(2)).toEqual([
      { kind: "literal", value: 1 },
      { kind: "literal", value: 2 }
    ]);
    expect(changed[1]?.args.slice(2)).toEqual([
      { kind: "literal", value: "{\"a\":\"1\",\"b\":\"2\"}" },
      { kind: "literal", value: "{\"a\":\"1\",\"b\":\"3\"}" }
    ]);
    expect(changed[2]?.args.slice(2)).toEqual([
      { kind: "literal", value: "idle" },
      { kind: "literal", value: "active" }
    ]);

    // Verify deterministic replay equality.
    expect(buildCausalDiffObservations(diff, 1, 250)).toEqual(causalObs);
  });

  it("produces unifiable changed_attr and appeared_node observations and handles missing before/after values as null", () => {
    const manualObs = buildCausalDiffObservations(
      {
        nodesAdded: ["n_z", "n_a"],
        nodesRemoved: ["n_old"],
        attrsChanged: [
          { nodeId: "n_b", attribute: "flag", nextValue: true },
          { nodeId: "n_a", attribute: "note", previousValue: "draft" }
        ],
        contextChanged: []
      },
      3,
      900
    );

    expect(manualObs.map((obs) => obs.predicate)).toEqual([
      "appeared_node",
      "appeared_node",
      "disappeared_node",
      "changed_attr",
      "changed_attr"
    ]);
    expect(manualObs[0]?.args).toEqual([{ kind: "nodeId", nodeId: "n_a" }]);
    expect(manualObs[1]?.args).toEqual([{ kind: "nodeId", nodeId: "n_z" }]);
    expect(manualObs[3]?.args).toEqual([
      { kind: "nodeId", nodeId: "n_a" },
      { kind: "literal", value: "note" },
      { kind: "literal", value: "draft" },
      { kind: "literal", value: null }
    ]);
    expect(manualObs[4]?.args).toEqual([
      { kind: "nodeId", nodeId: "n_b" },
      { kind: "literal", value: "flag" },
      { kind: "literal", value: null },
      { kind: "literal", value: true }
    ]);

    const byPredicate = new Map<string, typeof manualObs[number][]>();
    for (const obs of manualObs) {
      const bucket = byPredicate.get(obs.predicate);
      if (bucket !== undefined) bucket.push(obs);
      else byPredicate.set(obs.predicate, [obs]);
    }
    const kb = compileKnowledgeBase([]);
    const wm = {
      snapshotId: "snap_manual",
      environmentId: "env_manual",
      stepIndex: 3,
      observedAtMs: 900,
      settled: true,
      context: {},
      nodes: new Map(),
      rootNodeIds: [],
      observations: manualObs,
      observationsByPredicate: byPredicate,
      observationsByNodeId: new Map(),
      stateSignature: "sig_manual",
      resolveRef: () => undefined
    };
    const inf = runStratifiedInference({ kb, workingMemory: wm });
    const evalResult = evaluateConditionClauses(
      [
        { atom: { predicate: "appeared_node", args: [{ kind: "variable", name: "added" }] } },
        {
          atom: {
            predicate: "changed_attr",
            args: [
              { kind: "variable", name: "added" },
              { kind: "literal", value: "note" },
              { kind: "literal", value: "draft" },
              { kind: "literal", value: null }
            ]
          }
        }
      ],
      {
        kb,
        workingMemory: wm,
        derivedFacts: inf.derivedFacts,
        derivedFactsByPredicate: inf.derivedFactsByPredicate,
        extraFacts: [],
        inputBindings: {}
      }
    );
    expect(evalResult.truth).toBe("true");
    expect(evalResult.matches[0]?.bindings.added).toEqual({ kind: "nodeId", nodeId: "n_a" });
  });
});
