import { describe, expect, it } from "vitest";
import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
import type {
  ConditionClause,
  FactAtom,
  FactTerm,
  GoalSpec,
  KnowledgePack,
  KnowledgePackDigestInput,
  TransitionRule
} from "@fluxiq/contracts/connections";
import type { JsonObject } from "@fluxiq/contracts/core";
import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";
import type { Environment, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import {
  advanceSymbolicTrackingState,
  buildBatchReadKey,
  runSymbolicBenchmarkLoop,
  shapeSymbolicRunOutputs
} from "../../planner/index.ts";
import { runSymbolicFluxNode } from "../index.ts";

function lit(value: string | number | boolean | null): FactTerm {
  return { kind: "literal", value };
}

function v(name: string, valueType?: string): FactTerm {
  return valueType !== undefined ? { kind: "variable", name, valueType } : { kind: "variable", name };
}

function atom(predicate: string, ...args: FactTerm[]): FactAtom {
  return { predicate, args };
}

function clause(factAtom: FactAtom, expectedTruth?: "true" | "false" | "unknown"): ConditionClause {
  return expectedTruth !== undefined ? { atom: factAtom, expectedTruth } : { atom: factAtom };
}

function makeTransition(
  id: string,
  when: readonly ConditionClause[],
  action: string,
  target: FactTerm,
  supportCount: number
): TransitionRule {
  return {
    kind: "transition",
    id,
    name: id,
    layer: "l2_environment",
    evidenceGrade: "validated",
    provenance: {
      supportCount,
      distinctContextCount: 2,
      logicalCounterexampleCount: 0,
      environmentFaultCount: 0,
      specificity: when.length,
      recencyMs: 1_000,
      linguisticMatchStrength: 1,
      supportIds: ["iter13-batch-drift"],
      logicalCounterexampleIds: [],
      source: "iter13-batch-drift"
    },
    when: [...when],
    do: { action, target },
    expect: [],
    safety: "read_only",
    enabled: true
  };
}

function createPaginatedEnv(): Environment {
  return defineEnvironment({
    id: "iter13-batch-drift-env",
    title: "Paginated Collection Drift Test Environment",
    runtime: "iter13-batch-drift",
    attributes: {
      role: { weight: 3, compare: "exact" },
      label: { weight: 4, compare: "text" },
      rowCount: { state: true }
    },
    identity: { idFrom: ["role", "label"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
    actions: {
      read_list: {
        description: "Read structured records from a collection.",
        params: z.object({ target: environmentNodeId() }),
        returns: "data",
        reads: ["label"],
        explorable: true,
        repeatable: true
      },
      next_page: {
        description: "Advance a paginated collection to its next batch.",
        params: z.object({ target: environmentNodeId() }),
        returns: "view",
        explorable: true
      }
    },
    guidance: { instructions: "Extract paginated collection batches." },
    words: { view: "screen", node: "item" }
  });
}

function createPaginatedKb(env: Environment) {
  const payload: KnowledgePackDigestInput = {
    schemaVersion: "1.0.0",
    id: "iter13.batch.drift",
    version: "0.1.0",
    name: "Iteration 13 Batch Drift Pack",
    layer: "l2_environment",
    dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id],
    facts: [
      {
        id: "l2.isa.next_page.next_batch",
        predicate: "is_a",
        args: [lit("next_page"), lit("next_batch")],
        layer: "l2_environment",
        evidenceGrade: "validated"
      }
    ],
    lexicon: [],
    rules: [
      makeTransition(
        "l2.read-list",
        [
          clause(atom("active_goal_kind", lit("extract_data"))),
          clause(atom("offers_action", v("list", "nodeId"), lit("read_list")))
        ],
        "read_list",
        v("list", "nodeId"),
        20
      ),
      makeTransition(
        "l2.next-page",
        [
          clause(atom("active_goal_kind", lit("extract_data"))),
          clause(atom("batch_read", v("list", "nodeId"), v("state", "string"))),
          clause(atom("offers_action", v("list", "nodeId"), lit("next_page")))
        ],
        "next_page",
        v("list", "nodeId"),
        5
      )
    ]
  };
  const pack: KnowledgePack = { ...payload, digest: computeKnowledgePackDigest(payload) };
  return compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, pack], env);
}

function makeBatchView(batchNum: number, statusLabel: string): EnvironmentView {
  return {
    settled: true,
    context: { screen: `catalog_batch_${String(batchNum)}` },
    nodes: [
      {
        ref: "results-list",
        attributes: { role: "list", label: "Catalog Results", rowCount: 2 },
        actions: ["read_list", "next_page"]
      },
      {
        ref: "status-indicator",
        attributes: { role: "status", label: statusLabel }
      }
    ]
  };
}

describe("batch_read afterStateSignature tracking under view stateSignature drift", () => {
  it("records both beforeStateSignature and afterStateSignature in advanceSymbolicTrackingState without double-counting batchesRead", () => {
    const next = advanceSymbolicTrackingState({
      previous: {},
      decision: {
        status: "act",
        goalEvaluation: { truth: "false", details: "need batch" },
        proofTree: {
          id: "proof_0",
          stepIndex: 0,
          snapshotId: "snap_0",
          modelDigest: "digest_0",
          decidedAtMs: 0,
          goalId: "g1",
          derivation: [],
          runnerUps: []
        }
      },
      executedOk: true,
      actionReturnsData: true,
      beforeStateSignature: "sig_before",
      afterStateSignature: "sig_after",
      targetNodeId: "0:406",
      dataReturned: { rows: [{ title: "Item A" }], coverage: { more: true } }
    });

    expect(next.batchesRead).toBe(1);
    expect(next.readCollectionKeys?.has(buildBatchReadKey("sig_before", "0:406"))).toBe(true);
    expect(next.readCollectionKeys?.has(buildBatchReadKey("sig_after", "0:406"))).toBe(true);
    expect(next.batchReadStateKeys?.has("sig_before")).toBe(true);
    expect(next.batchReadStateKeys?.has("sig_after")).toBe(true);
  });

  it("selects next_page instead of duplicating read_list in runSymbolicFluxNode when stateSignature drifts during read_list", async () => {
    const env = createPaginatedEnv();
    const kb = createPaginatedKb(env);
    const goal: GoalSpec = {
      id: "extract-two-batches",
      kind: "extract_data",
      fields: ["title"],
      extraction: { batchLimit: 2 }
    };

    const batch1Data: JsonObject = {
      rows: [{ title: "Alpha" }, { title: "Beta" }],
      coverage: { more: true }
    };
    const batch2Data: JsonObject = {
      rows: [{ title: "Gamma" }, { title: "Delta" }],
      coverage: { more: false }
    };

    let batchNum = 1;
    let currentView = makeBatchView(1, "Idle 0");
    const dispatched: string[] = [];

    const result = await runSymbolicFluxNode({
      environment: env,
      kb,
      goal,
      options: { reasoner: "symbolic", recordings: true, offlineEngine: false, teacherOnGap: "off" },
      getView: () => currentView,
      dispatch: (req) => {
        dispatched.push(`${req.action}:${String(req.targetRef ?? "")}`);
        if (req.action === "read_list") {
          // Simulate unrelated async status drift during a read-only extraction so afterStateSignature !== beforeStateSignature.
          currentView = makeBatchView(batchNum, `Refreshed after read ${String(batchNum)}`);
          return {
            ok: true,
            view: currentView,
            data: batchNum === 1 ? batch1Data : batch2Data
          };
        }
        if (req.action === "next_page") {
          batchNum += 1;
          currentView = makeBatchView(batchNum, `Loaded batch ${String(batchNum)}`);
          return { ok: true, view: currentView };
        }
        return { ok: false, error: `Unexpected action ${req.action}` };
      }
    });

    expect(result.status).toBe("achieved");
    expect(dispatched).toEqual([
      "read_list:results-list",
      "next_page:results-list",
      "read_list:results-list"
    ]);
    // Confirm drift actually changed stateSignature across the first read_list step.
    expect(result.recordings[0]?.afterStateSignature).not.toBe(
      result.recordings[0]?.beforeStateSignature
    );
    const shaped = shapeSymbolicRunOutputs(result.dataReturned, { goal, kb });
    expect(shaped).toMatchObject({
      columns: ["title"],
      rows: [{ title: "Alpha" }, { title: "Beta" }, { title: "Gamma" }, { title: "Delta" }],
      batchesRead: 2
    });
  });

  it("selects next_page instead of duplicating read_list in runSymbolicBenchmarkLoop when stateSignature drifts during read_list", () => {
    const env = createPaginatedEnv();
    const kb = createPaginatedKb(env);
    const goal: GoalSpec = {
      id: "session-extract-two-batches",
      kind: "extract_data",
      fields: ["title"],
      extraction: { batchLimit: 2 }
    };

    const batch1Data: JsonObject = {
      rows: [{ title: "Book 1" }],
      coverage: { more: true }
    };
    const batch2Data: JsonObject = {
      rows: [{ title: "Book 2" }],
      coverage: { more: false }
    };

    let batchNum = 1;
    let currentView = makeBatchView(1, "Status A");
    const actions: string[] = [];

    const result = runSymbolicBenchmarkLoop({
      environment: env,
      kb,
      goal,
      maxCycleSafeSteps: 10,
      world: {
        currentView: () => currentView,
        perform: (action) => {
          actions.push(action);
          if (action === "read_list") {
            currentView = makeBatchView(batchNum, `Status B ${String(batchNum)}`);
            return {
              ok: true,
              view: currentView,
              data: batchNum === 1 ? batch1Data : batch2Data
            };
          }
          if (action === "next_page") {
            batchNum += 1;
            currentView = makeBatchView(batchNum, `Status C ${String(batchNum)}`);
            return { ok: true, view: currentView };
          }
          return { ok: false, error: `Unexpected action ${action}` };
        }
      }
    });

    expect(result.status).toBe("achieved");
    expect(actions).toEqual(["read_list", "next_page", "read_list"]);
    expect(result.steps[1]?.workingMemory.stateSignature).not.toBe(
      result.steps[0]?.workingMemory.stateSignature
    );
  });
});
