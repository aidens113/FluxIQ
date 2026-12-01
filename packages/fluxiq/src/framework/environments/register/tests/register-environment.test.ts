// @fluxiq-test-group real-sql
// A real FluxIQ instance with a kiosk client over Core's own gateway: the
// registration's six parts, and the step a model's core.run_node call drafted
// replayed through Core's runtime engine after its target moved, with no model.

import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { Environment, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { CLIENT_GATEWAY_PROTOCOL_VERSION } from "../../../../client-gateway/index.ts";
import type { JsonObject } from "../../../../core/index.ts";
import type { AutomationStudioFlowDocument } from "../../../../flows/authoring/model/index.ts";
import { automationStudioFlowBootstrapDraftNodeStep, type AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../runtime/llm/index.ts";
import { FluxIQ } from "../../../index.ts";
import { kioskEnvironment, paymentScreen } from "../../tests/made-up-environment.ts";
import { EnvironmentRegistrationError, registerEnvironment } from "../index.ts";

type Lane = { fluxiq: FluxIQ; sends: JsonObject[]; sendView(view: EnvironmentView): Promise<void> };

async function lane(run: (lane: Lane) => Promise<void>, domainId: string | null = "kiosk"): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), "environment-register-"));
  const options = { rootDir: root, ...(domainId === null ? {} : { domainId }), loadEnv: false, modelProvidersEnabled: false };
  const bootstrap = FluxIQ.create(options);
  try { await bootstrap.setup(); } finally { await bootstrap.close(); }
  const fluxiq = FluxIQ.create(options);
  const gateway = fluxiq.programs.clientGateway;
  const sends: JsonObject[] = [];
  const client = gateway.connect({ socket: { send: (raw) => {
    const envelope = JSON.parse(raw) as { type: string; payload: JsonObject };
    if (envelope.type !== "server.execute_action") return;
    sends.push(envelope.payload);
    queueMicrotask(() => { void gateway.receive(client.sessionId, { id: `result.${sends.length}`, protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: Date.now(), type: "client.action_result", payload: { commandId: String(envelope.payload.commandId), status: "succeeded", payload: {} } }); });
  } } });
  let message = 0;
  try {
    await gateway.receive(client.sessionId, { id: "hello", protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: Date.now(), type: "client.hello", payload: { clientId: "kiosk.client", clientType: "custom", capabilities: [] } });
    const pairing = gateway.snapshot().pairings.find((item) => item.requestedBySessionId === client.sessionId)!;
    await gateway.approvePairing(pairing.pairingCode, { approvedByUserId: "kiosk.user" });
    const sendView = async (view: EnvironmentView) => {
      message += 1;
      await gateway.receive(client.sessionId, { id: `view.${message}`, protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: Date.now(), type: "client.state_update", payload: { state: { view: view as unknown as JsonObject }, metadata: { domainId: "kiosk", inputId: "kiosk.view" } } });
    };
    await run({ fluxiq, sends, sendView });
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
    expect(fluxiq.programs.automationStudio.getFlowBootstrapGenerationRuntimeReadiness()).toBeDefined();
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

  it("replays the step the model's core.run_node call drafted through Core's runtime engine after its target moved, by identity, with no model", async () => lane(async ({ fluxiq, sends, sendView }) => {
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
    const program = fluxiq.programs.automationStudio;
    const project = await program.createProject({ name: "Kiosk replay", domainId: "kiosk" });
    const flow: AutomationStudioFlowDocument = { schemaVersion: "0.1", flowId: "flow.kiosk", ownerKind: "routine", ownerId: "routine.kiosk", name: "Tap Send", createdAt: 1, updatedAt: 1, nodes: [{ id: "send", definitionId: step!.node!, parameterValues: { target: saved } }], edges: [] };
    await program.createFlow({ projectId: project.id, flowId: flow.flowId, name: flow.name });
    await program.saveFlowGenerationInstruction({ projectId: project.id, flowId: flow.flowId, instruction: "Tap Send once." });
    const result = await program.runRuntimeSession({ projectId: project.id, flow, adaptiveMode: "no_llm_intervention" });
    expect(result.status, result.trace?.message).toBe("succeeded");
    expect(sends.map((payload) => ({ actionType: payload.actionType, target: payload.target, parameters: payload.parameters }))).toEqual([{ actionType: "kiosk.tap", target: { ref: "r-send-moved" }, parameters: { target: "r-send-moved" } }]);
  }));
});
