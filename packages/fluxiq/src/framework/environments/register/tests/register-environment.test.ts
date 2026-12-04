// @fluxiq-test-group real-sql
// A real FluxIQ instance with a kiosk client over Core's own gateway: the
// registration's six parts, and the step a model's core.run_node call drafted
// replayed by a FluxNode run through Core's runtime engine after its target
// moved, with no model.

import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { Environment, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { FLUXNODE_FLOW_EXPORT_FORMAT, fluxNodeSpecHash, fluxNodeSpecSchema, parseFluxNodeRunRequest, type FluxNodeRunEvent, type FluxNodeRunResult } from "@fluxiq/contracts/fluxnode";
import { CLIENT_GATEWAY_PROTOCOL_VERSION } from "../../../../client-gateway/index.ts";
import type { JsonObject } from "../../../../core/index.ts";
import type { FluxIQRuntimeCommand, FluxIQRuntimeExecutionContext } from "../../../../runtime/index.ts";
import { automationStudioFlowBootstrapDraftNodeStep, type AutomationStudioLlmEvidenceToolExecutionResult, type AutomationStudioLlmProvider, type AutomationStudioLlmTaskRequest } from "../../../../runtime/llm/index.ts";
import { automationStudioFlowDraftStepIsProposed, type AutomationStudioFlowDraftStep } from "../../../../runtime/flow-authoring/draft/index.ts";
import { AutomationStudioOfflineEngineActsRegistry } from "../../../../runtime/automation-runtimes/index.ts";
import { automationStudioAnswerFirstStepsDigest } from "../../../automation-service/service/answer-first/index.ts";
import type { FluxNodeCaller, FluxNodeService } from "../../../automation-service/service/fluxnode/index.ts";
import { FluxIQ } from "../../../index.ts";
import { environmentNodeIdentityRecord, environmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import { kioskEnvironment, paymentScreen, receiptScreen } from "../../tests/made-up-environment.ts";
import { EnvironmentRegistrationError, registerEnvironment } from "../index.ts";

type Lane = { fluxiq: FluxIQ; sends: JsonObject[]; sendView(view: EnvironmentView): Promise<void>; /** Has the client show this screen and lose its answer to each command from now on. */ losesAnswers(shows: EnvironmentView): void };

const OWNER: FluxNodeCaller = { principal: "owner", policy: "FluxNodeRunner", via: "open_mode" };

/** Starts a FluxNode run and reads its events to `ended`, then its result. */
async function runToEnd(fluxNodes: FluxNodeService, body: unknown): Promise<{ events: FluxNodeRunEvent[]; result: FluxNodeRunResult }> {
  const request = parseFluxNodeRunRequest(body);
  if (!request.ok) throw new Error(JSON.stringify(request.issues));
  const started = await fluxNodes.start(OWNER, request.value);
  if (!started.ok) throw new Error(JSON.stringify(started.refusal));
  const stream = await fluxNodes.events(OWNER, started.value.runId, 0, new AbortController().signal);
  if (!stream.ok) throw new Error(JSON.stringify(stream.refusal));
  const events: FluxNodeRunEvent[] = [];
  for await (const event of stream.value) events.push(event);
  const state = await fluxNodes.get(OWNER, started.value.runId);
  if (!state.ok || !state.value.result) throw new Error(`the run ended with no result: ${JSON.stringify(events)}`);
  return { events, result: state.value.result as FluxNodeRunResult };
}

async function lane(run: (lane: Lane) => Promise<void>, domainId: string | null = "kiosk"): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), "environment-register-"));
  const options = { rootDir: root, ...(domainId === null ? {} : { domainId }), loadEnv: false, modelProvidersEnabled: false };
  const bootstrap = FluxIQ.create(options);
  try { await bootstrap.setup(); } finally { await bootstrap.close(); }
  const fluxiq = FluxIQ.create(options);
  const gateway = fluxiq.programs.clientGateway;
  const sends: JsonObject[] = [];
  let losing: EnvironmentView | undefined;
  let message = 0;
  const client = gateway.connect({ socket: { send: (raw) => {
    const envelope = JSON.parse(raw) as { type: string; payload: JsonObject };
    if (envelope.type !== "server.execute_action") return;
    sends.push(envelope.payload);
    queueMicrotask(async () => {
      if (losing !== undefined) await sendView(losing);
      await gateway.receive(client.sessionId, { id: `result.${sends.length}`, protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: Date.now(), type: "client.action_result", payload: { commandId: String(envelope.payload.commandId), status: losing === undefined ? "succeeded" : "interrupted", payload: {} } });
    });
  } } });
  const sendView = async (view: EnvironmentView) => {
    message += 1;
    await gateway.receive(client.sessionId, { id: `view.${message}`, protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: Date.now(), type: "client.state_update", payload: { state: { view: view as unknown as JsonObject }, metadata: { domainId: "kiosk", inputId: "kiosk.view" } } });
  };
  try {
    await gateway.receive(client.sessionId, { id: "hello", protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: Date.now(), type: "client.hello", payload: { clientId: "kiosk.client", clientType: "custom", capabilities: [] } });
    const pairing = gateway.snapshot().pairings.find((item) => item.requestedBySessionId === client.sessionId)!;
    await gateway.approvePairing(pairing.pairingCode, { approvedByUserId: "kiosk.user" });
    await run({ fluxiq, sends, sendView, losesAnswers: (shows) => { losing = shows; } });
  } finally {
    await fluxiq.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
}

describe("registerEnvironment checks what it is given", () => {
  it("re-runs the definition check, so a hand-built environment with an unknown act class is refused at registration", () => {
    const handBuilt = { ...kioskEnvironment, actions: { ...kioskEnvironment.actions, pay: { ...kioskEnvironment.actions.pay!, lasting: "Money" } } };
    expect(() => registerEnvironment({} as FluxIQ, handBuilt as unknown as Environment)).toThrow("environment.invalid_lasting");
    expect(() => registerEnvironment({} as FluxIQ, { id: "x" } as unknown as Environment)).toThrow(/^environment\./u);
  });

  it("refuses a runtime no FluxNode can name by stating the runtime rule, and a missing part by its name", () => {
    expect(() => registerEnvironment({} as FluxIQ, { ...kioskEnvironment, runtime: "Ticket_Kiosk" } as unknown as Environment)).toThrow(/1 to 32 of lowercase a-z, 0-9 and "-", starting with a letter/u);
    expect(() => registerEnvironment({} as FluxIQ, { ...kioskEnvironment, attributes: undefined } as unknown as Environment)).toThrow(/^environment\.missing_attributes: attributes is missing/u);
  });
});

describe("registerEnvironment", () => {
  it("compiles the environment into Core's six registrations and the one runtime bundle of its one runtime", async () => lane(async ({ fluxiq }) => {
    registerEnvironment(fluxiq, kioskEnvironment);
    const domain = fluxiq.domains.maybeGet("kiosk")?.manifest;
    expect(domain?.inputs?.map((input) => [input.id, input.role, input.outputId ?? null])).toEqual([
      ["kiosk.view", "state", null], ["kiosk.recorded.tap", "action", "kiosk.tap"], ["kiosk.recorded.type", "action", "kiosk.type"], ["kiosk.recorded.pay", "action", "kiosk.pay"], ["kiosk.recorded.read", "action", "kiosk.read"]
    ]);
    expect(domain?.outputs?.map((output) => [output.id, output.safety?.level])).toEqual([["kiosk.tap", "safe"], ["kiosk.type", "safe"], ["kiosk.pay", "destructive"], ["kiosk.read", "safe"]]);
    const io = fluxiq.ioSnapshot("kiosk");
    expect(io.inputs.map((input) => input.ioId)).toEqual(["kiosk.recorded.pay", "kiosk.recorded.read", "kiosk.recorded.tap", "kiosk.recorded.type", "kiosk.view"]);
    expect(io.outputs.map((output) => output.ioId)).toEqual(["kiosk.pay", "kiosk.read", "kiosk.tap", "kiosk.type"]);
    expect(fluxiq.validateDomainIo("kiosk")).toEqual([]);
    expect(fluxiq.programs.automationStudio.listRecordingDomains().find((entry) => entry.domainId === "kiosk")?.events.map((event) => event.eventType)).toEqual(["pressed"]);
    expect(fluxiq.programs.automationStudio.nativeRuntimeSummary("kiosk")).toEqual({ bound: true, definitionCount: 4, recordingMapperCount: 1 });
    const adapter = fluxiq.runtime.adaptersList().find((entry) => entry.adapterId === "kiosk.environment");
    expect(await adapter?.capabilities()).toEqual([{ id: "kiosk.actions", label: "Ticket kiosk", kind: "action", domainId: "kiosk", actionTypes: ["kiosk.tap", "kiosk.type", "kiosk.pay", "kiosk.read"], outputIds: ["kiosk.tap", "kiosk.type", "kiosk.pay", "kiosk.read"] }]);
    const bundle = fluxiq.runtimeBundles.forRuntime("kiosk");
    expect(bundle?.domainId).toBe("kiosk");
    expect(bundle?.evidence?.tools.map((tool) => tool.toolId)).toEqual(["core.show_more"]);
    expect(bundle?.evidence?.runsNodes?.runnable).toEqual(["kiosk.tap", "kiosk.type", "kiosk.pay", "kiosk.read"]);
    expect(fluxiq.runtimeBundles.forRuntime(kioskEnvironment.runtime)).toBe(bundle);
    expect(bundle?.nodes?.listDefinitions()).toHaveLength(4);
    // The offline engine is never left out: the node runtime holds the environment's half of the state engine, and that
    // half its acts in the engine (`../../offline/`).
    const traceState = bundle?.nodes?.getTargetHooks("kiosk")?.traceStateDomain;
    expect(traceState?.labelCall({ actionType: "kiosk.read", compared: { actionType: "kiosk.read", target: null, parameters: {} }, key: "" })).toBe("read");
    expect(traceState?.labelCall({ actionType: "kiosk.pay", compared: { actionType: "kiosk.pay", target: null, parameters: {} }, key: "" })).toBe("act");
    expect(AutomationStudioOfflineEngineActsRegistry.of(traceState!)).toBeTypeOf("function");
    expect(fluxiq.programs.automationStudio.getFlowBootstrapGenerationRuntimeReadiness()).toBeDefined();
  }));

  it.each(["io", "runtime"] as const)("settles a saved step whose answer was lost by the screen that came after it: %s", async (path) => lane(async ({ fluxiq, sends, sendView, losesAnswers }) => {
    registerEnvironment(fluxiq, kioskEnvironment);
    await sendView(paymentScreen());
    const amount = paymentScreen().nodes.find(({ ref }) => ref === "r-amount")!;
    const parameters = { target: environmentNodeIdentityRecord(environmentNodeRules(kioskEnvironment), amount) as unknown as JsonObject };
    losesAnswers(receiptScreen());
    const done = path === "io"
      ? await fluxiq.io.dispatchOutput({ domainId: "kiosk", outputId: "kiosk.tap", payload: parameters })
      : await fluxiq.runtime.adaptersList().find(({ adapterId }) => adapterId === "kiosk.environment")!.execute({ kind: "execute_action", commandId: "step", outputId: "kiosk.tap", actionType: "kiosk.tap", parameters } as FluxIQRuntimeCommand, {} as FluxIQRuntimeExecutionContext);
    expect(done).toMatchObject({ status: "succeeded" });
    expect(sends).toHaveLength(1);
  }));

  it("refuses a second environment on one instance, and an instance running another domain, before changing anything", async () => {
    await lane(async ({ fluxiq }) => {
      registerEnvironment(fluxiq, kioskEnvironment);
      expect(() => registerEnvironment(fluxiq, kioskEnvironment)).toThrow(EnvironmentRegistrationError);
    });
    await lane(async ({ fluxiq }) => {
      expect(() => registerEnvironment(fluxiq, kioskEnvironment)).toThrow("environment.register.other_active_domain");
      expect(fluxiq.domains.maybeGet("kiosk")).toBeNull();
      expect(fluxiq.runtimeBundles.multiple).toBe(false);
    }, "elsewhere");
  });

  it("replays the step the model's core.run_node call drafted in a FluxNode run after its target moved, by identity, with no model", async () => lane(async ({ fluxiq, sends, sendView }) => {
    registerEnvironment(fluxiq, kioskEnvironment);
    await sendView(paymentScreen());
    const evidence = fluxiq.runtimeBundles.forRuntime(kioskEnvironment.runtime)!.evidence!;
    const scope = { projectId: "project.kiosk", flowId: "flow.kiosk", permission: async () => ({ permitted: true as const }) };
    const opened = await evidence.executeTool({ ...scope, callId: "initial.core.show_more", toolId: "core.show_more", value: {} }) as AutomationStudioLlmEvidenceToolExecutionResult;
    const line = String((opened.evidence as JsonObject).view).split("\n").find((entry) => entry.includes('"Send"'));
    const send = /\[(n[a-z0-9]+)\]/u.exec(line ?? "")![1]!;
    const ran = await evidence.executeTool({ ...scope, callId: "call.1", toolId: "core.run_node", value: { node: "kiosk.tap", parameters: { target: send }, consequences: [] } }) as AutomationStudioLlmEvidenceToolExecutionResult;
    expect(sends.map((payload) => payload.target)).toEqual([{ ref: "r-send" }]);
    const step = automationStudioFlowBootstrapDraftNodeStep({ position: 1, iteration: 1, toolId: "core.run_node", actionId: ran.draft!.actionId!, input: ran.draft!.input!, ranWith: ran.draft!.ranWith!, effect: "mutate", disposition: "kept" });
    expect(step?.node).toBe("kiosk.tap");
    const saved = (ran.draft!.ranWith!.parameters as JsonObject).target!;
    expect(JSON.stringify(saved)).not.toContain(send);
    sends.length = 0;
    const moved = paymentScreen({ payFirst: false });
    const actions = moved.nodes[3]!.children!;
    actions[0] = { ...actions[0]!, ref: "r-send-moved", attributes: { ...actions[0]!.attributes, area: { x: 140, y: 460, width: 80, height: 30 } } };
    await sendView(moved);

    // The drafted step, filed as a FluxNode's learned Flow through the FluxNode service's import, so the FluxNode's next
    // run replays it: the one way into Core's engine (`automation-service/service/fluxnode/`).
    // A model is configured, as a connected client has one (a FluxNode run with none waits for setup before routing),
    // and the replay must never ask it to decide anything.
    const asked: AutomationStudioLlmTaskRequest[] = [];
    const provider: AutomationStudioLlmProvider = {
      metadata: { provider: "scripted", model: "never-asked" },
      estimateCostUsd: () => 0,
      runTask: async (request) => {
        asked.push(request);
        if (request.metadata?.source === "instructionAuthority") return { response: { kind: "evidence_tool_decision", summary: "Read.", decision: { kind: "complete", result: { instructed: [] } } }, usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2, estimatedCostUsd: 0 } };
        throw new Error(`a replay asks no model, and it was asked for ${request.taskKind}`);
      }
    };
    fluxiq.programs.automationStudio.bindLlmExecutionProvider(() => ({ provider }));
    const fluxNodes = fluxiq.programs.fluxNodes;
    const spec = fluxNodeSpecSchema.parse({ name: "kiosk.tap-send", runtime: kioskEnvironment.runtime, goal: "Tap Send once.", start: "kiosk://checkout", scope: { acts: ["send"] }, options: { judge: "off" } });
    const savedSteps: AutomationStudioFlowDraftStep[] = [{ position: 1, iteration: 1, callId: "call.1", toolId: "core.run_node", disposition: "kept", ...ran.draft!, actionId: ran.draft!.actionId!, input: ran.draft!.input!, effect: ran.draft!.effect ?? "mutate" }];
    const stepsDigest = automationStudioAnswerFirstStepsDigest(savedSteps.filter(automationStudioFlowDraftStepIsProposed));
    const imported = await fluxNodes.importFlow(OWNER, { replace: false, flow: {
      format: FLUXNODE_FLOW_EXPORT_FORMAT, formatVersion: 1, name: spec.name, specHash: await fluxNodeSpecHash(spec), flowId: "flow.kiosk", flowPath: "nodes/kiosk/tap-send",
      flowVersion: 1, pinned: false, exportedAt: 1, stepsDigest,
      flow: { artifact: { metadata: { fluxNode: { spec } } } as unknown as JsonObject, saved: { steps: savedSteps, stepsDigest } as unknown as JsonObject }
    } });
    if (!imported.ok) throw new Error(JSON.stringify(imported.refusal));
    const ended = await runToEnd(fluxNodes, { name: spec.name, inputs: {} });
    expect(ended.result, JSON.stringify(ended.events)).toMatchObject({ status: "achieved", path: "replayed", cost: { calls: 0 }, flowId: imported.value.flowId });
    expect(asked.filter((request) => request.metadata?.source !== "instructionAuthority").map((request) => request.taskKind)).toEqual([]);
    expect(sends.map((payload) => ({ actionType: payload.actionType, target: payload.target, parameters: payload.parameters }))).toEqual([{ actionType: "kiosk.tap", target: { ref: "r-send-moved" }, parameters: { target: "r-send-moved" } }]);
  }));
});
