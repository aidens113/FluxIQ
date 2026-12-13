// @fluxiq-test-group real-sql
// End-to-end tests for embedded local mode (`FluxIQ.local()` / `createLocalFluxIQ`):
// 1. In-memory environment + FluxNode: Run 1 explores, Run 2 replays at 0 calls, close + reopen on same dataDir
//    replays at 0 calls across SQLite restarts (even with targets moved and no model configured).
// 2. Recording lifecycle: startRecording -> record -> stopRecording -> listRecordings -> deleteRecordings,
//    plus refresh(envId) and onRecording callbacks.
// 3. Keyed model resolution/validation for anthropic and deepseek without network calls (defaults, explicit model,
//    invalid/mismatched validation, memory-only key never written to dataDir, outbound leak check).
// 4. Temp dataDir auto-cleanup on close() / asyncDispose, plus executeLocalAction params/refs validation & screening.

import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Environment, EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { FluxIQ, SdkError } from "@fluxiq/sdk";
import type { JsonObject } from "../../core/index.ts";
import { shownId } from "../../framework/tests/kiosk-fluxnode-lane.ts";
import {
  automationStudioLlmProviderDefaultModel,
  type AutomationStudioLlmProvider,
  type AutomationStudioLlmTaskRequest
} from "../../runtime/llm/index.ts";
import { executeLocalAction } from "../execute-action.ts";
import {
  createLocalFluxIQ,
  defineEnvironment,
  defineFluxNode,
  environmentNodeId,
  pipeline,
  secret,
  z
} from "../index.ts";
import { prepareLocalModelResolver } from "../model-binding.ts";

vi.setConfig({ testTimeout: 300_000 });

const USAGE = { inputTokens: 10, outputTokens: 5, totalTokens: 15, estimatedCostUsd: 0.001 };
const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function createCounterEnvironment(): Environment {
  return defineEnvironment({
    id: "counter_kiosk",
    title: "Counter Kiosk",
    runtime: "counter-kiosk",
    attributes: {
      role: { weight: 12, compare: "loose", showToModel: true, modelFormat: "value" },
      text: { weight: 28, showToModel: true, modelFormat: "quoted" },
      value: { showToModel: true },
      path: { weight: 10, compare: "path", showToModel: false },
      token: { weight: 4, showToModel: false }
    },
    identity: { idFrom: ["role", "text"] },
    actions: {
      tap: { description: "Tap a control.", params: z.object({ target: environmentNodeId() }) },
      confirm: { description: "Confirm the pass.", params: z.object({ target: environmentNodeId() }), lasting: "change" },
      read: { description: "Read the current status.", params: z.object({}), returns: "data" }
    },
    recording: {
      pressed: (event) => {
        const node = event.payload?.node;
        return node && typeof node === "object" && !Array.isArray(node)
          ? { action: "tap", params: { target: node as unknown as EnvironmentNode } }
          : null;
      }
    },
    guidance: { instructions: "Tap a control by its id, or read the current status." },
    words: { view: "screen", node: "control" }
  });
}

function createCounterWorld(moved = false) {
  let screen: "list" | "checkout" | "done" = "list";
  const performed: Array<{ action: string; refs: Record<string, string>; params: JsonObject; screen: string }> = [];
  const suffix = moved ? "-moved" : "";
  const views = (): Record<"list" | "checkout" | "done", EnvironmentView> => ({
    list: {
      settled: true,
      nodes: [
        {
          ref: `r-open${suffix}`,
          attributes: {
            role: "button",
            text: "Open Pass",
            path: moved ? "screen/v2/open" : "screen/v1/open"
          },
          actions: ["tap"]
        },
        {
          ref: `r-secret${suffix}`,
          attributes: { role: "field", text: "Vault Token", token: "vault-secret-8472" },
          secret: ["token"],
          actions: []
        }
      ]
    },
    checkout: {
      settled: true,
      nodes: [
        {
          ref: `r-confirm${suffix}`,
          attributes: {
            role: "button",
            text: "Confirm Pass",
            path: moved ? "screen/v2/confirm" : "screen/v1/confirm"
          },
          actions: ["tap", "confirm"]
        }
      ]
    },
    done: {
      settled: true,
      nodes: [
        {
          ref: `r-status${suffix}`,
          attributes: { role: "badge", text: "Pass Ready", value: "active" },
          actions: ["read"]
        }
      ]
    }
  });

  return {
    performed,
    get screen() {
      return screen;
    },
    reset() {
      screen = "list";
    },
    capture: () => views()[screen],
    perform: (action: string, refs: Record<string, string>, params: JsonObject) => {
      performed.push({ action, refs: { ...refs }, params, screen });
      if (action === "tap" && screen === "list" && refs.target === `r-open${suffix}`) {
        screen = "checkout";
        return { view: views().checkout };
      }
      if (action === "confirm" && screen === "checkout" && refs.target === `r-confirm${suffix}`) {
        screen = "done";
        return { view: views().done };
      }
      if (action === "read" && screen === "done") {
        return { data: { status: "active" } };
      }
      return { status: "failed" as const, acted: false as const, error: `Unexpected ${action} on ${screen}` };
    }
  };
}

function scriptedDecisionProvider(
  asked: AutomationStudioLlmTaskRequest[],
  script: ReadonlyArray<JsonObject | ((request: AutomationStudioLlmTaskRequest) => JsonObject)>
): AutomationStudioLlmProvider {
  let index = 0;
  return {
    metadata: { provider: "scripted", model: "scripted-local" },
    estimateCostUsd: () => USAGE.estimatedCostUsd,
    runTask: async (request) => {
      asked.push(request);
      if (request.metadata?.source === "instructionAuthority") {
        return {
          response: { kind: "evidence_tool_decision", summary: "Read.", decision: { kind: "complete", result: { instructed: [] } } },
          usage: USAGE
        };
      }
      const step = script[index];
      index += 1;
      if (!step) {
        throw new Error(`Unexpected extra model call: ${request.taskKind}`);
      }
      const decision = typeof step === "function" ? step(request) : step;
      return {
        response: { kind: "evidence_tool_decision", summary: "Scripted.", decision },
        usage: USAGE
      };
    }
  };
}

async function listAllFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await listAllFiles(full)));
    else if (entry.isFile()) files.push(full);
  }
  return files;
}

describe("FluxIQ.local() embedded mode", () => {
  it("explores in Run 1, replays at 0 calls in Run 2, and replays at 0 calls after closing & reopening dataDir", async () => {
    const dataDir = await mkdtemp(path.join(os.tmpdir(), "fluxiq-local-persist-"));
    cleanups.push(async () => {
      await rm(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    });

    const environment = createCounterEnvironment();
    const world1 = createCounterWorld(false);
    const asked: AutomationStudioLlmTaskRequest[] = [];
    const provider = scriptedDecisionProvider(asked, [
      {
        kind: "tool_call",
        callId: "declare",
        toolId: "core.set_result_processing",
        input: { process: null, why: "Confirms a pass with no extracted data rows." }
      },
      (request) => ({
        kind: "tool_call",
        callId: "open",
        toolId: "core.run_node",
        input: { node: "counter_kiosk.tap", parameters: { target: shownId(request, "Open Pass") }, consequences: [] }
      }),
      (request) => ({
        kind: "tool_call",
        callId: "confirm",
        toolId: "core.run_node",
        input: {
          node: "counter_kiosk.confirm",
          parameters: { target: shownId(request, "Confirm Pass") },
          consequences: ["modify_existing"]
        }
      }),
      { kind: "complete", result: { answer: "Opened and confirmed the pass.", summary: "Opened and confirmed the pass." } }
    ]);

    const node = defineFluxNode({
      name: "counter.confirm-pass",
      runtime: environment.runtime,
      goal: "Open the pass and confirm it.",
      start: "list",
      scope: { acts: ["change"] },
      options: { judge: "off" }
    });

    const local1 = await FluxIQ.local({
      dataDir,
      model: { provider },
      environments: [{ environment, capture: world1.capture, perform: world1.perform }]
    });
    cleanups.push(() => local1.close());
    expect(local1.dataDir).toBe(path.resolve(dataDir));
    expect(local1).toBeInstanceOf(FluxIQ);

    // Run 1: explores via the scripted model.
    const run1 = await local1.run(node, {});
    expect(run1).toMatchObject({ status: "achieved", path: "explored", flowPath: "nodes/counter/confirm-pass" });
    expect(run1.cost.calls).toBe(4);
    expect(asked).toHaveLength(4);
    expect(world1.performed.map((entry) => entry.refs.target)).toEqual(["r-open", "r-confirm"]);

    // Run 2: reset environment screen and replay with zero model calls.
    world1.reset();
    await local1.refresh(environment.id);
    const run2 = await local1.run(node, {});
    expect(run2).toMatchObject({
      status: "achieved",
      path: "replayed",
      flowId: run1.flowId,
      cost: { calls: 0, tokens: 0, usd: 0 }
    });
    expect(asked).toHaveLength(4);
    expect(world1.performed.slice(2).map((entry) => entry.refs.target)).toEqual(["r-open", "r-confirm"]);

    await local1.close();

    // Reopen on the same dataDir with moved refs/paths and NO model configured: SQLite persistence replays at 0 calls.
    const world2 = createCounterWorld(true);
    const local2 = await FluxIQ.local({
      dataDir,
      environments: [{ environment, capture: world2.capture, perform: world2.perform }]
    });
    cleanups.push(async () => {
      await local2.close();
    });

    const run3 = await local2.run(node, {});
    expect(run3).toMatchObject({
      status: "achieved",
      path: "replayed",
      flowId: run1.flowId,
      cost: { calls: 0, tokens: 0, usd: 0 }
    });
    expect(world2.performed.map((entry) => entry.refs.target)).toEqual(["r-open-moved", "r-confirm-moved"]);
    await local2.close();
  });

  it("supports startRecording -> record -> stopRecording -> listRecordings -> deleteRecordings and onRecording", async () => {
    const environment = createCounterEnvironment();
    const world = createCounterWorld(false);
    const recordingEvents: Array<{ recordingId: string; description?: string } | undefined> = [];

    const local = await createLocalFluxIQ({
      environments: [
        {
          environment,
          capture: world.capture,
          perform: world.perform,
          clientId: "local.counter.rec",
          onRecording: (recording) => {
            recordingEvents.push(recording);
          }
        }
      ]
    });
    const tempDir = local.dataDir;
    cleanups.push(async () => {
      await local.close();
    });

    const openNode = world.capture().nodes[0]!;
    await expect(
      local.record(environment.id, { eventType: "pressed", payload: { node: openNode as unknown as JsonObject } })
    ).rejects.toThrow(/No recording is active/u);

    const started = await local.startRecording({
      description: "Press Open Pass",
      clientId: "local.counter.rec",
      domainId: environment.id
    });
    expect(started.status).toBe("recording");
    expect(recordingEvents[0]).toEqual({ recordingId: started.recordingId });

    await expect(
      local.record(environment.id, { eventType: "unmapped_event", payload: {} })
    ).rejects.toThrow(/declares no recording mapper/u);
    await expect(local.record("unknown_env", { eventType: "pressed", payload: {} })).rejects.toThrow(/No environment/u);

    await local.record(environment.id, {
      eventType: "pressed",
      payload: { node: openNode as unknown as JsonObject }
    });

    const stopped = await local.stopRecording({ recordingId: started.recordingId });
    expect(stopped).toMatchObject({ recordingId: started.recordingId, status: "completed" });
    expect(recordingEvents[1]).toBeUndefined();

    const listed = await local.listRecordings({});
    expect(listed.total).toBe(1);
    expect(listed.recordings[0]?.recordingId).toBe(started.recordingId);

    const deleted = await local.deleteRecordings({ recordingIds: [started.recordingId] });
    expect(deleted.deletedRecordingIds).toEqual([started.recordingId]);

    const afterDelete = await local.listRecordings({});
    expect(afterDelete.total).toBe(0);
    expect(afterDelete.recordings).toEqual([]);

    // Closing removes the owned temp directory automatically.
    expect(existsSync(tempDir)).toBe(true);
    await local[Symbol.asyncDispose]();
    expect(existsSync(tempDir)).toBe(false);
  });

  it("resolves & validates anthropic and deepseek keys in memory without network calls", async () => {
    const anthropicKey = "sk-ant-memory-only-test-key-001";
    const deepseekKey = "sk-ds-memory-only-test-key-002";

    const anthropicDefault = automationStudioLlmProviderDefaultModel("anthropic");
    const deepseekDefault = automationStudioLlmProviderDefaultModel("deepseek");

    const anthropicResolved = prepareLocalModelResolver({ provider: "anthropic", apiKey: anthropicKey })({
      projectId: "p1",
      flowId: "f1"
    });
    expect(anthropicResolved?.provider.metadata).toEqual({ provider: "anthropic", model: anthropicDefault });

    const deepseekResolved = prepareLocalModelResolver({ provider: "deepseek", apiKey: deepseekKey })({
      projectId: "p1",
      flowId: "f1"
    });
    expect(deepseekResolved?.provider.metadata).toEqual({ provider: "deepseek", model: deepseekDefault });

    // Validation errors fail eagerly without network calls.
    await expect(FluxIQ.local({ model: { provider: "anthropic", apiKey: "   " } })).rejects.toThrow(/non-empty string/u);
    await expect(
      FluxIQ.local({ model: { provider: "anthropic", apiKey: anthropicKey, model: "deepseek-flash" } })
    ).rejects.toThrow(/does not belong to the selected provider/u);
    await expect(
      FluxIQ.local({ model: { provider: "deepseek", apiKey: deepseekKey, model: "unknown-model-id" } })
    ).rejects.toThrow(/Unsupported/u);

    // Rejects an access-only client setting cleanly and cleans up temp dir.
    await expect(
      FluxIQ.local({
        model: { provider: "anthropic", apiKey: anthropicKey },
        settings: { permissions: { askAtStart: "always" } } as unknown as NonNullable<
          NonNullable<Parameters<typeof FluxIQ.local>[0]>["settings"]
        >
      })
    ).rejects.toBeInstanceOf(SdkError);

    // Outbound credential leak check refuses before fetch is invoked.
    const fetchSpy = vi.fn(fetch);
    vi.stubGlobal("fetch", fetchSpy);
    try {
      const leakTask: AutomationStudioLlmTaskRequest = {
        requestId: "req-leak-1",
        idempotencyKey: "idem-leak-1",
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
                title: "Leak guard",
                body: `Do not send ${anthropicKey} anywhere.`,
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
      await expect(anthropicResolved!.provider.runTask(leakTask)).rejects.toThrow(/credential/u);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }

    // Booting FluxIQ.local with a keyed provider never writes the apiKey anywhere in dataDir.
    const dataDir = await mkdtemp(path.join(os.tmpdir(), "fluxiq-local-key-"));
    cleanups.push(async () => {
      await rm(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    });
    const keyed = await FluxIQ.local({
      dataDir,
      model: { provider: "deepseek", apiKey: deepseekKey }
    });
    await keyed.close();

    for (const file of await listAllFiles(dataDir)) {
      const content = await readFile(file, "utf8");
      expect(content).not.toContain(deepseekKey);
    }
  });

  it("validates environment.actions params/refs cleanly and screens secrets on server.execute_action", async () => {
    const env = defineEnvironment({
      id: "nested_env",
      title: "Nested Env",
      runtime: "nested-env",
      attributes: {
        role: { weight: 10, showToModel: true },
        text: { weight: 20, showToModel: true },
        pin: { weight: 5, showToModel: false }
      },
      identity: { idFrom: ["role", "text"] },
      actions: {
        link: {
          description: "Connect two controls.",
          params: z.object({
            target: environmentNodeId(),
            next: z.object({ control: environmentNodeId() }),
            label: z.string()
          })
        }
      },
      guidance: { instructions: "Link controls." }
    });

    const view: EnvironmentView = {
      settled: true,
      nodes: [
        { ref: "r-a", attributes: { role: "item", text: "Alpha", pin: "secret-pin-9911" }, secret: ["pin"], actions: ["link"] },
        { ref: "r-b", attributes: { role: "item", text: "Beta" }, actions: ["link"] }
      ]
    };

    const unknownAction = await executeLocalAction(
      env,
      { capture: () => view, perform: () => ({ view }) },
      { commandId: "c1", actionType: "nested_env.missing", parameters: {}, lasting: false },
      view
    );
    expect(unknownAction.result).toMatchObject({ status: "failed", error: "environment.unknown_action" });

    const missingLasting = await executeLocalAction(
      env,
      { capture: () => view, perform: () => ({ view }) },
      { commandId: "c2", actionType: "nested_env.link", parameters: {} },
      view
    );
    expect(missingLasting.result).toMatchObject({ status: "failed", error: "environment_client.lasting_missing" });

    const badParams = await executeLocalAction(
      env,
      { capture: () => view, perform: () => ({ view }) },
      { commandId: "c3", actionType: "nested_env.link", parameters: { target: "r-a", next: {}, label: 123 as unknown as string }, lasting: false },
      view
    );
    expect(badParams.result).toMatchObject({ status: "failed", error: "environment_client.invalid_params" });

    let received: { action: string; refs: Record<string, string>; params: JsonObject } | undefined;
    const valid = await executeLocalAction(
      env,
      {
        capture: () => view,
        perform: (action, refs, params) => {
          received = { action, refs, params };
          return { view, message: "Used secret-pin-9911 on Alpha" };
        }
      },
      {
        commandId: "c4",
        actionType: "nested_env.link",
        parameters: { target: "r-a", next: { control: "r-b" }, label: "join" },
        lasting: false
      },
      view
    );
    expect(received).toEqual({
      action: "link",
      refs: { target: "r-a", "next.control": "r-b" },
      params: { next: {}, label: "join" }
    });
    expect(valid.result.status).toBe("succeeded");
    expect(valid.result.message).toBe("Used [withheld] on Alpha");
    expect(JSON.stringify(valid.result.payload)).not.toContain("secret-pin-9911");
  });

  it("re-exports defineFluxNode, pipeline, secret, and z from fluxiq/local", () => {
    expect(typeof defineFluxNode).toBe("function");
    expect(typeof pipeline).toBe("function");
    expect(typeof secret).toBe("function");
    expect(typeof z.object).toBe("function");
  });
});
