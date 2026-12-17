// @fluxiq-test-group real-sql
// End-to-end tests for embedded local FluxIQ enhancements:
// 1. Dynamic multi-client attachClient/detachClient/listClients on a single registered environment,
//    routing targeted runs via `context.clientSessionId` and targeting `refresh`/`record`.
// 2. Runtime `setModel()` switching + lazy `apiKey` resolver callback (Vault-style on-demand lookup,
//    locked refusal, key rotation, outbound leak check).
// 3. Action-only non-lasting Flow exploration + 0-call replay when `judge: "off"`.

import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Environment, EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../core/index.ts";
import { shownId } from "../../framework/tests/kiosk-fluxnode-lane.ts";
import type { AutomationStudioLlmProvider, AutomationStudioLlmTaskRequest } from "../../runtime/llm/index.ts";
import {
  createLocalFluxIQ,
  defineEnvironment,
  defineFluxNode,
  environmentNodeId,
  z
} from "../index.ts";
import { prepareLocalModelResolver } from "../model-binding.ts";

vi.setConfig({ testTimeout: 300_000 });

const USAGE = { inputTokens: 10, outputTokens: 5, totalTokens: 15, estimatedCostUsd: 0.001 };
const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function createActionOnlyEnvironment(): Environment {
  return defineEnvironment({
    id: "mini_game",
    title: "Mini Game",
    runtime: "mini-game",
    attributes: {
      role: { weight: 12, compare: "loose", showToModel: true, modelFormat: "value" },
      text: { weight: 28, showToModel: true, modelFormat: "quoted" },
      path: { weight: 10, compare: "path", showToModel: false }
    },
    identity: { idFrom: ["role", "text"] },
    actions: {
      tap: { description: "Tap a control.", params: z.object({ target: environmentNodeId() }) }
    },
    recording: {
      pressed: (event) => {
        const node = event.payload?.node;
        return node && typeof node === "object" && !Array.isArray(node)
          ? { action: "tap", params: { target: node as unknown as EnvironmentNode } }
          : null;
      }
    },
    guidance: { instructions: "Tap the rock, then tap bank." },
    words: { view: "screen", node: "control" }
  });
}

function createActionOnlyWorld(label: string) {
  let screen: "start" | "mid" | "end" = "start";
  const performed: Array<{ action: string; target: string | undefined; screen: string }> = [];
  const view = (): EnvironmentView => {
    if (screen === "start") {
      return {
        settled: true,
        nodes: [{ ref: `${label}-rock`, attributes: { role: "object", text: "Copper Rock", path: `${label}/rock` }, actions: ["tap"] }]
      };
    }
    if (screen === "mid") {
      return {
        settled: true,
        nodes: [{ ref: `${label}-bank`, attributes: { role: "object", text: "Bank Chest", path: `${label}/bank` }, actions: ["tap"] }]
      };
    }
    return {
      settled: true,
      nodes: [{ ref: `${label}-done`, attributes: { role: "status", text: "Banked", path: `${label}/done` }, actions: [] }]
    };
  };
  return {
    get screen() {
      return screen;
    },
    performed,
    capture: (): EnvironmentView => view(),
    perform: (action: string, refs: Record<string, string>) => {
      performed.push({ action, target: refs.target, screen });
      if (action === "tap" && screen === "start" && refs.target === `${label}-rock`) {
        screen = "mid";
        return { view: view() };
      }
      if (action === "tap" && screen === "mid" && refs.target === `${label}-bank`) {
        screen = "end";
        return { view: view() };
      }
      return { acted: false as const, message: `Unexpected ${action} on ${screen}` };
    }
  };
}

function scriptedDecisionProvider(
  asked: AutomationStudioLlmTaskRequest[],
  script: ReadonlyArray<JsonObject | ((request: AutomationStudioLlmTaskRequest) => JsonObject)>
): AutomationStudioLlmProvider {
  let index = 0;
  return {
    metadata: { provider: "test", model: "local-mc-script" },
    async runTask(request) {
      asked.push(request);
      const step = script[index];
      index += 1;
      if (!step) throw new Error(`Unexpected extra model call: ${request.taskKind}`);
      const decision = typeof step === "function" ? step(request) : step;
      return {
        response: { kind: "evidence_tool_decision", summary: "Scripted.", decision },
        usage: USAGE
      };
    }
  };
}

function makeDiagnosisTask(body: string): AutomationStudioLlmTaskRequest {
  return {
    requestId: "req-lazy-1",
    idempotencyKey: "idem-lazy-1",
    timeoutMs: 10_000,
    estimatedInputTokens: 100,
    taskKind: "runtime_diagnosis",
    promptVersion: "automation-studio.runtime-diagnosis.v1",
    expectedOutput: "diagnosis",
    tokenLimits: { maxInputTokens: 8_000, maxOutputTokens: 2_000, maxTotalTokens: 10_000 },
    maxEstimatedCostUsd: 0.25,
    context: {
      schemaVersion: "0.1",
      taskKind: "runtime_diagnosis",
      promptVersion: "automation-studio.runtime-diagnosis.v1",
      projectId: "p1",
      flowId: "f1",
      instructions: {
        instructions: [
          {
            instructionId: "inst-1",
            scopeKind: "flow",
            title: "Task",
            body,
            priority: 1,
            requirement: "required",
            tags: []
          }
        ],
        instructionIds: ["inst-1"],
        diagnostics: [],
        tokenBudget: 8_000,
        estimatedTokens: 20
      }
    }
  };
}

describe("fluxiq/local multi-client, setModel, and action-only replay", () => {
  it("supports dynamic attachClient/detachClient on one environment, clientSessionId routing, setModel, and 0-call action-only replay", async () => {
    const dataDir = await mkdtemp(path.join(os.tmpdir(), "fluxiq-local-mc-"));
    cleanups.push(async () => {
      await rm(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    });

    const env = createActionOnlyEnvironment();
    const worldA = createActionOnlyWorld("a");
    const worldB = createActionOnlyWorld("b");
    const asked: AutomationStudioLlmTaskRequest[] = [];
    const provider = scriptedDecisionProvider(asked, [
      {
        kind: "tool_call",
        callId: "declare",
        toolId: "core.set_result_processing",
        input: { process: null, why: "Action-only non-lasting task with no extracted rows." }
      },
      (request) => ({
        kind: "tool_call",
        callId: "tap-rock",
        toolId: "core.run_node",
        input: { node: "mini_game.tap", parameters: { target: shownId(request, "Copper Rock") }, consequences: [] }
      }),
      (request) => ({
        kind: "tool_call",
        callId: "tap-bank",
        toolId: "core.run_node",
        input: { node: "mini_game.tap", parameters: { target: shownId(request, "Bank Chest") }, consequences: [] }
      }),
      { kind: "complete", result: { answer: "Mined and banked.", summary: "Mined and banked." } }
    ]);

    // Register the environment definition only (zero initial clients) and no model yet.
    const local = await createLocalFluxIQ({ dataDir, environments: [env] });
    cleanups.push(() => local.close());
    expect(local.listClients()).toEqual([]);

    // Bind scripted model dynamically via setModel().
    local.setModel({ provider });

    const clientA = await local.attachClient({
      environmentId: env.id,
      clientId: "inst-a",
      name: "Instance A",
      capture: worldA.capture,
      perform: worldA.perform
    });
    const clientB = await local.attachClient({
      environmentId: env.id,
      clientId: "inst-b",
      name: "Instance B",
      capture: worldB.capture,
      perform: worldB.perform
    });
    expect(local.listClients()).toEqual([clientA, clientB]);

    // Ambiguous environmentId target fails clearly when >1 clients are attached; clientId & sessionId work.
    await expect(local.refresh(env.id)).rejects.toThrow(/Multiple clients/u);
    await local.refresh("inst-a");
    await local.refresh(clientB.sessionId);

    // Run 1: explore action-only non-lasting Flow with judge: "off" targeting client A only.
    const node = defineFluxNode({
      name: "mini-game.mine-and-bank",
      runtime: env.runtime,
      goal: "Tap Copper Rock then tap Bank Chest.",
      start: "start",
      scope: { acts: [] },
      options: { judge: "off" }
    });
    const run1 = await local.run(node, {}, { context: { clientSessionId: clientA.sessionId } });
    expect(run1.status).toBe("achieved");
    expect(worldA.screen).toBe("end");
    expect(worldB.performed).toEqual([]);
    expect(asked.length).toBeGreaterThan(0);

    // Unbind model via setModel(undefined) so any accidental LLM call during replay would fail.
    local.setModel(undefined);

    // Run 2: replay the action-only non-lasting Flow on client B at 0 LLM calls!
    const callsBefore = asked.length;
    const run2 = await local.run(node, {}, { context: { clientSessionId: clientB.sessionId } });
    expect(run2.status).toBe("achieved");
    expect(worldB.screen).toBe("end");
    expect(asked.length).toBe(callsBefore);

    // Detach client A cleanly; only client B remains and env.id is unambiguous again.
    await local.detachClient("inst-a");
    expect(local.listClients()).toEqual([clientB]);
    await local.refresh(env.id);

    // Recording on client B via sessionId works cleanly.
    const rec = await local.startRecording({ description: "Client B demo" });
    await local.record(clientB.sessionId, {
      eventType: "pressed",
      payload: { node: { ref: "b-rock", attributes: { role: "object", text: "Copper Rock" } } as unknown as JsonObject }
    });
    await local.stopRecording({ recordingId: rec.recordingId });
  });

  it("supports lazy Vault-style apiKey callback with dynamic rotation, locked refusal, and leak prevention", async () => {
    let activeKey: string | null = "sk-ant-vault-v1-secret";
    const resolved = prepareLocalModelResolver({
      provider: "anthropic",
      apiKey: async () => activeKey
    })({ projectId: "p1", flowId: "f1" });
    expect(resolved?.provider).toBeDefined();

    const seenHeaders: string[] = [];
    const fetchSpy = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      seenHeaders.push(headers.get("authorization") ?? "");
      return new Response(
        JSON.stringify({
          type: "error",
          error: { type: "invalid_request_error", message: "mock-sentinel-stop" }
        }),
        { status: 400, headers: { "content-type": "application/json" } }
      );
    });
    vi.stubGlobal("fetch", fetchSpy);
    try {
      // Outbound leak check refuses before fetch is invoked.
      await expect(
        resolved!.provider.runTask(makeDiagnosisTask(`Never leak ${activeKey}.`))
      ).rejects.toThrow(/credential/u);
      expect(fetchSpy).not.toHaveBeenCalled();

      // Rotated key is fetched lazily on the next call and sent in Authorization header.
      activeKey = "sk-ant-vault-v2-rotated";
      await expect(
        resolved!.provider.runTask(makeDiagnosisTask("Diagnose timeout."))
      ).rejects.toThrow();
      expect(seenHeaders).toEqual(["Bearer sk-ant-vault-v2-rotated"]);

      // Locked Vault (null) refuses cleanly before fetch.
      activeKey = null;
      await expect(
        resolved!.provider.runTask(makeDiagnosisTask("Diagnose timeout."))
      ).rejects.toThrow(/unavailable/u);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("forwards custom fetchImpl to keyed local providers without invoking global fetch and rejects invalid fetchImpl", async () => {
    expect(() =>
      prepareLocalModelResolver({
        provider: "anthropic",
        apiKey: "sk-ant-test-key",
        fetchImpl: "not-a-function" as unknown as typeof fetch
      })
    ).toThrow(/fetchImpl must be a function/u);

    const customFetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      expect(headers.get("authorization")).toBe("Bearer sk-ant-routed-key");
      return new Response(
        JSON.stringify({
          type: "error",
          error: { type: "invalid_request_error", message: "routed-fetch-intercepted" }
        }),
        { status: 400, headers: { "content-type": "application/json" } }
      );
    });
    const globalFetchSpy = vi.fn();
    vi.stubGlobal("fetch", globalFetchSpy);
    try {
      const resolved = prepareLocalModelResolver({
        provider: "anthropic",
        apiKey: "sk-ant-routed-key",
        fetchImpl: customFetch as unknown as typeof fetch
      })({ projectId: "p1", flowId: "f1" });
      await expect(
        resolved!.provider.runTask(makeDiagnosisTask("Route through custom fetchImpl."))
      ).rejects.toThrow();
      expect(customFetch).toHaveBeenCalledTimes(1);
      expect(globalFetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
