// @fluxiq-test-group real-sql
// End-to-end tests verifying Wave 3 wiring across:
// 1. environmentEvidenceRuntime.preparePrediction -> clientGateway.prepareHints.send ->
//    server.prepare_hint (unqueued) -> local/environment-bridge -> LocalEnvironmentBinding.prepare
//    (including throwing/rejecting callbacks never disrupting action execution).
// 2. automationStudioStepBeforeNext invoking onBeforeNextStep with outgoing edge definition ids
//    and ignoring thrown callback errors.
// 3. Offline engine isolation: environmentGatewayPort exposes no sendPrepareHint.

import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Environment, EnvironmentPrepareHint, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { ClientGatewayService } from "../../client-gateway/index.ts";
import { environmentGatewayPort } from "../../framework/environments/client/index.ts";
import { automationStudioStepBeforeNext, type AutomationStudioStepLoopContext } from "../../engine/automation/step-loop/index.ts";
import { FluxIQ as FluxIQRuntime } from "../../framework/index.ts";
import { createNextActionPredictionStore } from "../../framework/persistence/automation/prediction/index.ts";
import { automationStudioAnswerFirstTaskKey } from "../../framework/automation-service/service/answer-first/task-key/index.ts";
import type { AutomationStudioLlmProvider, AutomationStudioLlmTaskRequest } from "../../runtime/llm/index.ts";
import { connectLocalEnvironments } from "../environment-bridge.ts";
import { createLocalFluxIQ, defineEnvironment, defineFluxNode, z } from "../index.ts";

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function makeKioskEnvironment(): Environment {
  return defineEnvironment({
    id: "pred_kiosk",
    title: "Prediction Kiosk",
    runtime: "pred-kiosk",
    attributes: {
      role: { weight: 12, compare: "loose", showToModel: true, modelFormat: "value" },
      text: { weight: 28, showToModel: true, modelFormat: "quoted" }
    },
    identity: { idFrom: ["role", "text"] },
    actions: {
      inspect: { description: "Read status.", params: z.object({}), returns: "data" },
      preview: { description: "Preview item.", params: z.object({}), speculative: true }
    },
    recording: {},
    guidance: { instructions: "Use kiosk controls." },
    words: { view: "screen", node: "control" }
  });
}

describe("Wave 3 prediction end-to-end plumbing", () => {
  it("delivers binding.preparePrediction through clientGateway.prepareHints unqueued without blocking actions", async () => {
    const rootDir = await mkdtemp(path.join(os.tmpdir(), "fluxiq-pred-e2e-"));
    const runtime = new FluxIQRuntime({
      rootDir,
      domainId: "pred_kiosk",
      loadEnv: false,
      envFiles: [],
      modelProvidersEnabled: false,
      iam: { profile: "local" }
    });
    cleanups.push(async () => {
      await runtime.close();
      await rm(rootDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    });

    const received: EnvironmentPrepareHint[] = [];
    const prepareErrors: unknown[] = [];
    const view: EnvironmentView = {
      settled: true,
      nodes: [{ ref: "r1", attributes: { role: "status", text: "Ready" }, actions: ["inspect"] }]
    };

    const connections = await connectLocalEnvironments(runtime, [
      {
        environment: makeKioskEnvironment(),
        clientId: "kiosk-1",
        capture: () => view,
        perform: async () => ({ status: "succeeded", data: { state: "ok" }, view }),
        prepare: (hint) => {
          received.push(hint);
          throw new Error("advisory prepare failure");
        },
        onPrepareError: (error) => {
          prepareErrors.push(error);
        }
      }
    ]);
    cleanups.push(() => connections.close());

    const binding = runtime.runtimeBundles.forRuntime("pred-kiosk")?.evidence;
    expect(binding?.preparePrediction).toBeTypeOf("function");

    const hint: EnvironmentPrepareHint = {
      hintId: "hint-e2e-1",
      taskId: "task-e2e",
      predictedAction: "pred_kiosk.preview",
      targetIdentityDigests: [],
      confidence: 0.9,
      matchTier: "settled",
      expiresAtMs: Date.now() + 30_000
    };
    binding!.preparePrediction!(hint);

    await vi.waitFor(() => {
      expect(received).toEqual([hint]);
      expect(prepareErrors).toHaveLength(1);
    });

    const session = runtime.programs.clientGateway.snapshot().sessions[0]!;
    // Unqueued: prepare hints never accumulate in the session outbound queue.
    expect(runtime.programs.clientGateway.outbound(session.sessionId).some((msg) => msg.type === "server.prepare_hint")).toBe(false);

    // Safety metadata and structural snapshot are surfaced cleanly.
    expect(binding?.predictionActionSafety?.("pred_kiosk.inspect")).toEqual({
      action: { returns: "data" },
      mutates: false
    });
    expect(binding?.predictionActionSafety?.("pred_kiosk.preview")).toEqual({
      action: { speculative: true }
    });
    const snapshot = binding?.predictionStateSnapshot?.({ projectId: "p1", flowId: "f1" });
    expect(snapshot?.incomplete).toBe(false);
    expect(snapshot?.availableActions).toEqual(["inspect"]);
    expect(snapshot?.nodes).toHaveLength(1);
  });

  it("automationStudioStepBeforeNext emits outgoing target definition ids and swallows advisory throws", async () => {
    const onBeforeNextStep = vi.fn(() => {
      throw new Error("hint listener boom");
    });
    const nodes = [
      { id: "n1", definitionId: "pred_kiosk.inspect" },
      { id: "n2", definitionId: "pred_kiosk.preview" }
    ];
    const ctx = {
      flow: {
        flowId: "f1",
        nodes,
        edges: [{ id: "e1", sourceNodeId: "n1", targetNodeId: "n2", sourcePortId: "success" }]
      },
      nodesById: new Map(nodes.map((node) => [node.id, node])),
      options: { onBeforeNextStep },
      attempts: [{ attemptId: "a1", nodeId: "n1", definitionId: "pred_kiosk.inspect", startedAt: 1, status: "succeeded", inputs: {}, outputs: { ok: true }, effects: [] }],
      values: {},
      arrival: { nodeId: "n1", attempts: 1, consumed: new Set(), ordinal: 1 },
      lifecycle: { arrivals: new Map(), incidents: new Map(), notes: [], executions: [], ledger: { has: () => false, record: () => undefined, entries: () => [] } },
      now: () => 2,
      runState: { completedActs: [] }
    } as unknown as AutomationStudioStepLoopContext;

    const outcome = await automationStudioStepBeforeNext(ctx, nodes[0]!, 0);
    expect(outcome).toBeUndefined();
    expect(onBeforeNextStep).toHaveBeenCalledTimes(1);
    expect(onBeforeNextStep).toHaveBeenCalledWith({
      node: nodes[0],
      outputs: { ok: true },
      outgoingTargetNodeIds: ["n2"],
      outgoingTargetDefinitionIds: ["pred_kiosk.preview"]
    });
  });

  it("offline-engine gateway port exposes no sendPrepareHint so isolated runs never emit hints", () => {
    const gateway = new ClientGatewayService();
    const port = environmentGatewayPort(gateway);
    expect(port.sendPrepareHint).toBeUndefined();
  });

  it("FluxNode runs via createLocalFluxIQ honor off, shadow, and speculate_prep replay warming", async () => {
    const dataDir = await mkdtemp(path.join(os.tmpdir(), "fluxiq-pred-run-"));
    cleanups.push(async () => {
      await rm(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    });

    const environment = makeKioskEnvironment();
    let step = 0;
    const views = (): EnvironmentView => ({
      settled: true,
      nodes: [
        {
          ref: step === 0 ? "r-preview" : "r-inspect",
          attributes: { role: "control", text: step === 0 ? "Preview" : "Inspect" },
          actions: step === 0 ? ["preview"] : ["inspect"]
        }
      ]
    });
    const receivedHints: EnvironmentPrepareHint[] = [];
    const asked: AutomationStudioLlmTaskRequest[] = [];
    const USAGE = { inputTokens: 10, outputTokens: 5, totalTokens: 15, estimatedCostUsd: 0.001 };
    const makeScriptedProvider = (): AutomationStudioLlmProvider => {
      let idx = 0;
      const script = [
        { kind: "tool_call", callId: "declare", toolId: "core.set_result_processing", input: { process: null, why: "Preview and inspect with no rows." } },
        { kind: "tool_call", callId: "step1", toolId: "core.run_node", input: { node: "pred_kiosk.preview", parameters: {} } },
        { kind: "tool_call", callId: "step2", toolId: "core.run_node", input: { node: "pred_kiosk.inspect", parameters: {} } },
        { kind: "complete", result: { answer: "Done.", summary: "Done." } }
      ] as const;
      return {
        metadata: { provider: "scripted", model: "scripted-local" },
        estimateCostUsd: () => USAGE.estimatedCostUsd,
        runTask: async (request) => {
          asked.push(request);
          if (request.metadata?.source === "instructionAuthority") {
            return { response: { kind: "evidence_tool_decision", summary: "Read.", decision: { kind: "complete", result: { instructed: [] } } }, usage: USAGE };
          }
          const decision = script[idx];
          idx += 1;
          if (!decision) throw new Error(`Unexpected extra model call: ${request.taskKind}`);
          return { response: { kind: "evidence_tool_decision", summary: "Scripted.", decision }, usage: USAGE };
        }
      };
    };

    const local = await createLocalFluxIQ({
      dataDir,
      model: { provider: makeScriptedProvider() },
      environments: [
        {
          environment,
          capture: () => views(),
          perform: async (action) => {
            if (action === "preview") step = 1;
            return { status: "succeeded", ...(action === "inspect" ? { data: { status: "ok" } } : {}), view: views() };
          },
          prepare: (hint) => {
            receivedHints.push(hint);
          }
        }
      ]
    });
    cleanups.push(() => local.close());

    const nodeOff = defineFluxNode({
      name: "pred.off-run",
      runtime: environment.runtime,
      goal: "Preview the item and inspect status.",
      start: "start",
      scope: { acts: [] },
      options: { judge: "off", prediction: "off" }
    });
    const runOff = await local.run(nodeOff, {});
    expect(runOff.status).toBe("achieved");
    expect(runOff.prediction).toBeUndefined();
    expect(receivedHints).toHaveLength(0);

    // Shadow run learns transitions from exploration and writes prediction store to disk.
    step = 0;
    await local.refresh(environment.id);
    local.setModel({ provider: makeScriptedProvider() });
    const nodeShadow = defineFluxNode({
      name: "pred.shadow-run",
      runtime: environment.runtime,
      goal: "Preview the item and inspect status.",
      start: "start",
      scope: { acts: [] },
      options: { judge: "off", prediction: "shadow" }
    });
    const runShadow = await local.run(nodeShadow, {});
    expect(runShadow.status).toBe("achieved");
    expect(runShadow.prediction).toBeDefined();
    expect(runShadow.prediction?.mode).toBe("shadow");
    expect(runShadow.prediction?.totalDecisions).toBeGreaterThan(0);

    // Verify persisted prediction entries survive inside the project's storage layout
    // (layout v2 stores logical `next-action-predictions/<taskId>.json` documents in SQLite
    // under `<dataDir>/.fluxiq/artifacts/automation-studio/projects`).
    const readPersisted = async (): Promise<number> => {
      const projectsRoot = path.join(dataDir, ".fluxiq", "artifacts", "automation-studio", "projects");
      const store = createNextActionPredictionStore({
        paths: {
          root: projectsRoot,
          projectFile: (projectId, ...parts) => path.join(projectsRoot, projectId, ...parts)
        }
      });
      const taskKey = automationStudioAnswerFirstTaskKey({
        instructionText: "Preview the item and inspect status.",
        startLocation: "start",
        callerKey: `fluxnode:${nodeShadow.name}:${runShadow.specHash}`
      });
      const entries = await store.list(runShadow.projectId!, taskKey);
      return entries.length;
    };
    expect(await readPersisted()).toBeGreaterThan(0);

    // Re-running the same FluxNode under speculate_prep replays the saved Flow at 0 LLM calls
    // and emits non-blocking prepare hints for outgoing edges.
    step = 0;
    await local.refresh(environment.id);
    const runPrep = await local.run(nodeShadow, {}, { overrides: { prediction: "speculate_prep" } });
    expect(runPrep.status).toBe("achieved");
    expect(runPrep.path).toBe("replayed");
    expect(runPrep.cost.calls).toBe(0);
    expect(runPrep.prediction?.mode).toBe("speculate_prep");
    await vi.waitFor(() => {
      expect(receivedHints.length).toBeGreaterThan(0);
    });
  }, 120_000);
});
