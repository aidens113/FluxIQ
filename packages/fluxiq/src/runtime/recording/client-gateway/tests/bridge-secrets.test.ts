// @fluxiq-test-group real-sql
// The recording bridge keeps no environment node's secret value, even when a
// gateway event or an action's answer reaches it with one (the gateway's own
// inbound door drops them first; this is the bridge's own screen behind it).
// Synthetic values only.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ClientGatewayActionResponse } from "@fluxiq/contracts/client-gateway";
import { CLIENT_GATEWAY_PROTOCOL_VERSION, ClientGatewayService, type ClientGatewayActionCommand, type ClientGatewayClientMessage, type ClientGatewayEvent } from "../../../../client-gateway/index.ts";
import type { JsonObject } from "../../../../core/index.ts";
import { defineInput, defineOutput, IoRegistry } from "../../../../io/index.ts";
import { AutomationStudioService } from "../../../../framework/automation-service/service.ts";
import { AutomationStudioClientGatewayBridge } from "../bridge.ts";

const SECRET = "synthetic-secret-5521";
const services: AutomationStudioService[] = [];

afterEach(async () => {
  await Promise.all(services.splice(0).map((service) => service.close()));
});

function codeNode(): JsonObject {
  return { ref: "r-code", attributes: { role: "field", text: "Code", value: SECRET }, secret: ["value"] };
}

function viewWithSecret(): JsonObject {
  return { settled: true, nodes: [codeNode()] };
}

function message<TType extends ClientGatewayClientMessage["type"]>(type: TType, payload: Extract<ClientGatewayClientMessage, { type: TType }>["payload"]): Extract<ClientGatewayClientMessage, { type: TType }> {
  return { id: `${type}.${Math.random().toString(36).slice(2)}`, type, protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: Date.now(), payload } as Extract<ClientGatewayClientMessage, { type: TType }>;
}

function kioskIo(): IoRegistry {
  const io = new IoRegistry();
  io.register({
    domainId: "kiosk",
    inputs: [
      defineInput({ definition: { id: "kiosk.view", title: "Screen", role: "state" }, mode: "stream" }),
      defineInput({
        definition: { id: "kiosk.recorded.type", title: "Recorded type", role: "action", outputId: "kiosk.type" },
        mode: "stream",
        outputBinding: { outputId: "kiosk.type", toPayload: (event) => (event.payload ?? {}) as JsonObject }
      })
    ],
    outputs: [defineOutput({ definition: { id: "kiosk.type", title: "Type" }, mode: "request", dispatch: (request) => ({ ok: true, outputId: request.outputId }) })]
  });
  return io;
}

describe("AutomationStudioClientGatewayBridge and secret values", () => {
  it("records a state update, a recorded act, a snapshot and an action's answer without the value", async () => {
    const gateway = new ClientGatewayService({ commandTimeoutMs: 1_000 });
    const automationStudio = new AutomationStudioService({ seedFixture: false });
    services.push(automationStudio);
    const onEvent = vi.spyOn(gateway, "onEvent");
    const bridge = new AutomationStudioClientGatewayBridge({ gateway, automationStudio, io: kioskIo(), stopDrainMs: 0 });
    const hear = onEvent.mock.calls[0]![0];
    const connected = gateway.connect();
    await gateway.receive(connected.sessionId, message("client.hello", { clientId: "client.kiosk", clientType: "custom", name: "Kiosk", metadata: { domainId: "kiosk" } }));
    await gateway.approvePairing(gateway.snapshot().pairings[0]?.pairingCode ?? "", { approvedByUserId: "user.test" });
    const session = gateway.snapshot().sessions.find((item) => item.sessionId === connected.sessionId)!;
    const recording = await bridge.startRecording({ description: "Shows the steps the automation repeats.", sessionId: session.sessionId, domainId: "kiosk" });

    // Straight to the bridge's own listener, as an event that never passed the inbound door would arrive.
    const events: ClientGatewayEvent[] = [
      { type: "client.state_update", session, message: message("client.state_update", { state: { view: viewWithSecret() }, metadata: { domainId: "kiosk", inputId: "kiosk.view" } }) },
      { type: "client.recording_event", session, message: message("client.recording_event", { domainId: "kiosk", eventType: "typed", payload: { target: codeNode(), text: "typed" }, metadata: { inputId: "kiosk.recorded.type" } }) },
      { type: "client.snapshot", session, message: message("client.snapshot", { kind: "state", state: { view: viewWithSecret() } }) }
    ];
    for (const event of events) await hear(event);

    // The answer reaches the bridge with the value, as one that never passed the inbound door would.
    const real = gateway.executeAction.bind(gateway) as (sessionId: string, command: ClientGatewayActionCommand) => ClientGatewayActionResponse;
    let commandId = "";
    const leaky = (sessionId: string, command: ClientGatewayActionCommand): ClientGatewayActionResponse => {
      const response = real(sessionId, command);
      commandId = response.commandId;
      return { ...response, result: response.result.then((result) => ({ ...result, payload: { view: viewWithSecret() } })) };
    };
    vi.spyOn(gateway, "executeAction").mockImplementationOnce(leaky as unknown as typeof gateway.executeAction);
    const acting = bridge.executeAction(session.sessionId, { lasting: true, actionType: "kiosk.type" });
    await gateway.receive(session.sessionId, message("client.action_result", { commandId, status: "succeeded" }));
    await acting;

    const stored = await automationStudio.getRecordingSession(recording.recordingId);
    expect(stored.timeline.map((entry) => entry.type)).toEqual(["observation", "action", "observation", "action"]);
    expect(JSON.stringify(stored.timeline)).not.toContain(SECRET);
    await gateway.close();
  });
});
