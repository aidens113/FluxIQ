import { describe, expect, it } from "vitest";
import type { ContrastiveProofTree, GoalSpec } from "@fluxiq/contracts/connections";
import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import {
  defineEnvironment,
  environmentNodeId,
  z,
  type EnvironmentNodeAttributeMap,
  type EnvironmentNodeAttributeValue,
  type EnvironmentView
} from "@fluxiq/contracts/environment-nodes";
import { runSymbolicFluxNode } from "../../adapter/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import {
  compileSymbolicTraceToFlow,
  createSymbolicStepIdentityRecord,
  replayCompiledSymbolicFlow,
  verifyCompiledFlowOffline,
  type SymbolicFlowDispatchCall,
  type SymbolicRecordedStep
} from "../index.ts";

function createCollectionEnvironment() {
  return defineEnvironment({
    id: "collection-param-env",
    title: "Collection Parameter Environment",
    runtime: "collection-test",
    attributes: {
      role: { weight: 3, compare: "exact" },
      label: { weight: 4, compare: "text" },
      batch: { weight: 2, compare: "exact" }
    },
    identity: {
      idFrom: ["role", "label"],
      sameNodeAt: 0.7,
      ambiguousWithin: 0.1
    },
    actions: {
      read_batch: {
        description: "Reads items from the addressed collection.",
        params: z.object({ collection: environmentNodeId() }),
        returns: "data"
      },
      advance_batch: {
        description: "Advances the addressed collection to the next batch.",
        params: z.object({ collection: environmentNodeId() }),
        returns: "view"
      }
    },
    guidance: { instructions: "Read and advance collections." },
    words: { view: "screen", node: "item" }
  });
}

function makeView(ref: string, batch: number): EnvironmentView {
  return {
    settled: true,
    context: { screen: `batch_${String(batch)}` },
    nodes: [
      {
        ref,
        attributes: {
          role: "collection",
          label: "Primary Archive",
          batch
        },
        actions: ["read_batch", "advance_batch"]
      }
    ]
  };
}

function toAttrMap(raw: Readonly<Record<string, JsonValue>>): EnvironmentNodeAttributeMap {
  const out: EnvironmentNodeAttributeMap = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
      out[k] = v as EnvironmentNodeAttributeValue;
    }
  }
  return out;
}

function makeProofTree(stepIndex: number, snapshotId: string): ContrastiveProofTree {
  return {
    id: `proof_${String(stepIndex)}`,
    snapshotId,
    modelDigest: "0".repeat(64),
    stepIndex,
    decidedAtMs: stepIndex * 1000,
    goalId: "read-and-advance",
    derivation: [],
    runnerUps: []
  };
}

describe("flow-compiler: non-target node parameter name end-to-end", () => {
  it("records, compiles, offline-verifies, and replays an action using 'collection' instead of 'target'", async () => {
    const environment = createCollectionEnvironment();
    const emptyKb = compileKnowledgeBase([], environment);
    const goal: GoalSpec = {
      id: "read-and-advance",
      kind: "achieve_facts",
      facts: []
    };

    const liveRef = "live-ref-archive-1";
    let currentBatch = 1;
    const dispatchedLiveParams: JsonObject[] = [];
    const batchOneData: JsonValue = { records: ["alpha", "beta"] };

    let phase = 0;
    const outcome = await runSymbolicFluxNode({
      environment,
      kb: emptyKb,
      goal,
      options: { offlineEngine: false, recordings: true },
      getView: () => makeView(liveRef, currentBatch),
      dispatch: (req) => {
        dispatchedLiveParams.push(req.params);
        if (req.action === "read_batch") {
          const parsed = environment.actions.read_batch.params.safeParse(req.params);
          expect(parsed.success).toBe(true);
          return { ok: true, data: batchOneData, view: makeView(liveRef, currentBatch) };
        }
        const parsed = environment.actions.advance_batch.params.safeParse(req.params);
        expect(parsed.success).toBe(true);
        currentBatch = 2;
        return { ok: true, view: makeView(liveRef, currentBatch) };
      },
      decideStep: (stepInput) => {
        const proofTree = makeProofTree(
          stepInput.workingMemory.stepIndex,
          stepInput.workingMemory.snapshotId
        );
        const collectionNode = [...stepInput.workingMemory.nodes.values()][0];
        if (phase === 0 && collectionNode !== undefined) {
          phase = 1;
          return {
            status: "act",
            goalEvaluation: { truth: "unknown", details: "Read batch 1." },
            action: {
              action: "read_batch",
              targetNodeId: collectionNode.nodeId,
              params: {},
              safety: "read_only",
              requiresPermission: false,
              actionKey: `read_batch:${collectionNode.nodeId}`
            },
            requiresPermission: false,
            proofTree
          };
        }
        if (phase === 1 && collectionNode !== undefined) {
          phase = 2;
          return {
            status: "act",
            goalEvaluation: { truth: "unknown", details: "Advance to batch 2." },
            action: {
              action: "advance_batch",
              targetNodeId: collectionNode.nodeId,
              params: {},
              safety: "reversible",
              requiresPermission: false,
              actionKey: `advance_batch:${collectionNode.nodeId}`
            },
            requiresPermission: false,
            proofTree
          };
        }
        return {
          status: "achieved",
          goalEvaluation: { truth: "true", details: "Batch read and advanced." },
          proofTree
        };
      }
    });

    expect(outcome.status).toBe("achieved");
    expect(outcome.recordings).toHaveLength(2);
    expect(dispatchedLiveParams).toEqual([
      { collection: liveRef },
      { collection: liveRef }
    ]);

    const recordedViews: EnvironmentView[] = [outcome.recordings[0]!.beforeView];
    const dataReturnedByStep: Record<number, JsonValue> = {};
    const recordedSteps: SymbolicRecordedStep[] = outcome.recordings.map((rec, index) => {
      recordedViews.push(rec.afterView);
      if (rec.dispatchResult.data !== undefined) {
        dataReturnedByStep[index] = rec.dispatchResult.data;
      }
      const targetIdentityRecord =
        rec.action.targetNodeAttributes !== undefined
          ? createSymbolicStepIdentityRecord(environment, {
              ref: "",
              attributes: toAttrMap(rec.action.targetNodeAttributes)
            })
          : undefined;
      return {
        stepIndex: index,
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
      flowId: "nodes/read-advance-collection",
      name: "Read And Advance Collection",
      environment,
      steps: recordedSteps
    });

    expect(compiled.steps).toHaveLength(2);
    expect(compiled.steps[0]?.targetParamName).toBe("collection");
    expect(compiled.steps[1]?.targetParamName).toBe("collection");
    expect(JSON.stringify(compiled)).not.toContain(liveRef);

    const verification = verifyCompiledFlowOffline({
      flow: compiled,
      recordings: [
        {
          recordingId: "recording_collection",
          views: recordedViews,
          dataReturnedByStep
        }
      ],
      environment
    });

    expect(verification.issues).toEqual([]);
    expect(verification.ok).toBe(true);
    expect(verification.stepsVerified).toBe(2);

    const replayRef = "replay-ref-archive-99";
    let replayBatch = 1;
    const replayCalls: SymbolicFlowDispatchCall[] = [];
    const replay = await replayCompiledSymbolicFlow({
      flow: compiled,
      environment,
      captureView: () => makeView(replayRef, replayBatch),
      dispatch: (call) => {
        replayCalls.push(call);
        if (call.action === "read_batch") {
          return { ok: true, data: batchOneData, view: makeView(replayRef, replayBatch) };
        }
        replayBatch = 2;
        return { ok: true, view: makeView(replayRef, replayBatch) };
      }
    });

    expect(replay.ok).toBe(true);
    expect(replay.status).toBe("completed");
    expect(replay.reasoningDecisions).toBe(0);
    expect(replay.stepsExecuted).toBe(2);
    expect(replay.dataReturned).toEqual([batchOneData]);
    expect(replayCalls.map((call) => call.params)).toEqual([
      { collection: replayRef },
      { collection: replayRef }
    ]);
    expect(replayBatch).toBe(2);
  });
});
