// @fluxiq-test-group real-sql
// End-to-end local FluxNode tests verifying:
// 1. EnvironmentAction.repeatable lets a repeatable action run multiple times on an
//    unchanged view without repeat refusal or no_effect failure.
// 2. FluxNode repeatPolicy overrides and deadlines.actionTimeoutMs / EnvironmentAction.timeoutMs
//    propagate end-to-end into runtime execution, resolved settings provenance, and gateway commands.
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Environment, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { ResolvedSettings } from "@fluxiq/contracts/settings";
import { FluxIQ as FluxIQRuntime } from "../../framework/index.ts";
import { initializeFluxIQServerStorage } from "../../server/headless/index.ts";
import { AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, type AutomationStudioLlmProvider } from "../../runtime/llm/index.ts";
import { runWithAutomationStudioRunSettings } from "../../runtime/run-settings/index.ts";
import { connectLocalEnvironments } from "../environment-bridge.ts";
import { createLocalFluxIQ, defineEnvironment, defineFluxNode, z } from "../index.ts";

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const USAGE = { inputTokens: 10, outputTokens: 5, totalTokens: 15, estimatedCostUsd: 0.001 };

function makePanelEnvironment(): Environment {
  return defineEnvironment({
    id: "panel_rt",
    title: "Repeatable Panel",
    runtime: "panel-rt",
    attributes: {
      role: { weight: 12, compare: "loose", showToModel: true, modelFormat: "value" },
      text: { weight: 28, showToModel: true, modelFormat: "quoted" }
    },
    identity: { idFrom: ["role", "text"] },
    actions: {
      nudge: { description: "Nudge control repeatedly.", params: z.object({}), repeatable: true },
      retryable: { description: "Non-repeatable control that may fail before succeeding.", params: z.object({}) },
      timed: { description: "Action with explicit timeout.", params: z.object({}), timeoutMs: 72_000 }
    },
    recording: {},
    guidance: { instructions: "Use panel controls." },
    words: { view: "screen", node: "control" }
  });
}

describe("local FluxNode repeatPolicy, repeatable actions, and action timeouts", () => {
  it("runs repeatable actions on an unchanged view via createLocalFluxIQ and records resolved repeatPolicy and actionTimeoutMs settings", async () => {
    const dataDir = await mkdtemp(path.join(os.tmpdir(), "fluxiq-repeat-timeout-"));
    cleanups.push(async () => {
      await rm(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    });

    const environment = makePanelEnvironment();
    let stage = 0;
    const currentView = (): EnvironmentView => ({
      settled: true,
      nodes: [
        {
          ref: "r-status",
          attributes: { role: "status", text: stage === 0 ? "Steady" : stage === 1 ? "Ready" : "Finished" },
          actions: ["nudge", "retryable", "timed"]
        }
      ]
    });

    const performed: string[] = [];
    let retryAttempts = 0;
    const makeProvider = (): AutomationStudioLlmProvider => {
      let idx = 0;
      const script = [
        { kind: "tool_call", callId: "decl", toolId: "core.set_result_processing", input: { process: null, why: "Action-only run." } },
        { kind: "tool_call", callId: "n1", toolId: "core.run_node", input: { node: "panel_rt.nudge", parameters: {} } },
        { kind: "tool_call", callId: "n2", toolId: "core.run_node", input: { node: "panel_rt.nudge", parameters: {} } },
        { kind: "tool_call", callId: "n3", toolId: "core.run_node", input: { node: "panel_rt.nudge", parameters: {} } },
        // Non-repeatable action fails twice with non-retryable client failure before succeeding on the 3rd call (allowed under relaxed exactRepeatLimit: 3, blocked after 1 under strict).
        { kind: "tool_call", callId: "r1", toolId: "core.run_node", input: { node: "panel_rt.retryable", parameters: {} } },
        { kind: "tool_call", callId: "r2", toolId: "core.run_node", input: { node: "panel_rt.retryable", parameters: {} } },
        { kind: "tool_call", callId: "r3", toolId: "core.run_node", input: { node: "panel_rt.retryable", parameters: {} } },
        { kind: "tool_call", callId: "t1", toolId: "core.run_node", input: { node: "panel_rt.timed", parameters: {} } },
        { kind: "complete", result: { answer: "Completed.", summary: "Completed." } }
      ] as const;
      return {
        metadata: { provider: "scripted", model: "scripted-local" },
        estimateCostUsd: () => USAGE.estimatedCostUsd,
        runTask: async (request) => {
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
      model: { provider: makeProvider() },
      environments: [
        {
          environment,
          capture: () => currentView(),
          perform: async (action) => {
            performed.push(action);
            if (action === "retryable") {
              retryAttempts += 1;
              if (retryAttempts <= 2) {
                return { status: "failed", error: "panel_rt.retryable.busy", view: currentView() };
              }
              stage = 1;
              return { status: "succeeded", view: currentView() };
            }
            if (action === "timed") stage = 2;
            return { status: "succeeded", view: currentView() };
          }
        }
      ]
    });
    cleanups.push(() => local.close());

    const node = defineFluxNode({
      name: "panel.repeat-timeout-run",
      runtime: environment.runtime,
      goal: "Nudge three times, retry non-repeatable control until it succeeds, and finish with timed.",
      start: "start",
      scope: { acts: [] },
      options: { judge: "off", recordings: false, offlineEngine: false },
      overrides: {
        repeatPolicy: { mode: "relaxed" },
        deadlines: { actionTimeoutMs: 48_000 }
      }
    });

    const result = await local.run(node, {});
    expect(result.status).toBe("achieved");
    expect(performed).toEqual(["nudge", "nudge", "nudge", "retryable", "retryable", "retryable", "timed"]);
    expect(result.settings?.["repeatPolicy.mode"]).toMatchObject({ value: "relaxed", setBy: "fluxnode" });
    expect(result.settings?.["deadlines.actionTimeoutMs"]).toMatchObject({ value: 48_000, setBy: "fluxnode" });

    // Contrast under strict mode: the 2nd identical failing call to non-repeatable `retryable` is blocked unrun by repeat guard.
    stage = 0;
    retryAttempts = 0;
    performed.length = 0;
    await local.refresh(environment.id);
    local.setModel({ provider: makeProvider() });
    const strictNode = defineFluxNode({
      name: "panel.strict-contrast",
      runtime: environment.runtime,
      goal: "Nudge three times, retry non-repeatable control until it succeeds, and finish with timed.",
      start: "start",
      scope: { acts: [] },
      options: { judge: "off", recordings: false, offlineEngine: false },
      overrides: { repeatPolicy: { mode: "strict" } }
    });
    const strictResult = await local.run(strictNode, {});
    expect(strictResult.status).toBe("achieved");
    expect(performed.filter((name) => name === "retryable")).toHaveLength(1);
  }, 120_000);

  it("delivers deadlines.actionTimeoutMs and action.timeoutMs through the live local client gateway", async () => {
    const rootDir = await mkdtemp(path.join(os.tmpdir(), "fluxiq-gw-timeout-"));
    const runtime = new FluxIQRuntime({
      rootDir,
      domainId: "panel_rt",
      loadEnv: false,
      envFiles: [],
      modelProvidersEnabled: false,
      iam: { profile: "local" }
    });
    cleanups.push(async () => {
      await runtime.close();
      await rm(rootDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    });
    await initializeFluxIQServerStorage(runtime);

    const environment = makePanelEnvironment();
    let stage = 0;
    const view = (): EnvironmentView => ({
      settled: true,
      nodes: [{ ref: "r-status", attributes: { role: "status", text: stage === 0 ? "Steady" : "Done" }, actions: ["nudge", "timed"] }]
    });
    const connections = await connectLocalEnvironments(runtime, [
      {
        environment,
        clientId: "panel-1",
        capture: () => view(),
        perform: async (action) => {
          if (action === "timed") stage = 1;
          return { status: "succeeded", view: view() };
        }
      }
    ]);
    cleanups.push(() => connections.close());

    const seenTimeouts: Array<{ actionType: string; timeoutMs: number | undefined }> = [];
    const gateway = runtime.programs.clientGateway;
    const origExecute = gateway.executeAction.bind(gateway);
    gateway.executeAction = ((sessionId, command, options) => {
      seenTimeouts.push({ actionType: command.actionType, timeoutMs: command.timeoutMs });
      return options === undefined ? origExecute(sessionId, command) : origExecute(sessionId, command, options);
    }) as typeof gateway.executeAction;

    const binding = runtime.runtimeBundles.forRuntime("panel-rt")?.evidence;
    expect(binding?.isRepeatableAction?.({ toolId: AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, value: { node: "panel_rt.nudge" } })).toBe(true);
    expect(binding?.isRepeatableAction?.({ toolId: AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, value: { node: "panel_rt.timed" } })).toBe(false);

    const explicit: ResolvedSettings = { "deadlines.actionTimeoutMs": { value: 48_000, setBy: "fluxnode" } };
    await runWithAutomationStudioRunSettings(explicit, async () => {
      const r1 = await binding!.executeTool({
        projectId: "p1", flowId: "f1", callId: "c1", toolId: AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID,
        value: { node: "panel_rt.nudge", parameters: {} },
        permission: async () => ({ permitted: true })
      });
      expect(r1).toMatchObject({ effectApplied: true, resultCode: "panel_rt.nudge.done" });
      const r2 = await binding!.executeTool({
        projectId: "p1", flowId: "f1", callId: "c2", toolId: AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID,
        value: { node: "panel_rt.timed", parameters: {} },
        permission: async () => ({ permitted: true })
      });
      expect(r2).toMatchObject({ effectApplied: true, resultCode: "panel_rt.timed.done" });
    });

    expect(seenTimeouts).toEqual([
      { actionType: "panel_rt.nudge", timeoutMs: 48_000 },
      { actionType: "panel_rt.timed", timeoutMs: 72_000 }
    ]);
  });
});
