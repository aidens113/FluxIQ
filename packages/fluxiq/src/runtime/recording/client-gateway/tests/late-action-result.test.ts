// @fluxiq-test-group real-sql
// A command answered after its client came back on a newer session is recorded all the same.
import { describe, expect, it, vi } from "vitest";
import { CLIENT_GATEWAY_PROTOCOL_VERSION, ClientGatewayService, type ClientGatewayClientMessage } from "../../../../client-gateway/index.ts";
import { AutomationStudioService } from "../../../../framework/automation-service/service.ts";
import { AutomationStudioClientGatewayBridge } from "../bridge.ts";

describe("an action's late result", () => {
  it("records an action whose result arrives after its client came back on a newer session and the old one was dropped", async () => {
    const gateway = new ClientGatewayService({ commandTimeoutMs: 1000 });
    const automationStudio = new AutomationStudioService({ seedFixture: false });
    const bridge = new AutomationStudioClientGatewayBridge({ gateway, automationStudio });
    const first = gateway.connect();
    await gateway.receive(first.sessionId, clientMessage("client.hello", { clientId: "worker.late", clientType: "worker", name: "Late worker" }));
    await gateway.approvePairing(gateway.snapshot().pairings[0]?.pairingCode ?? "", { approvedByUserId: "user.late" });
    await bridge.startRecording({ description: "Shows the steps the automation repeats.", sessionId: first.sessionId, recordingId: "recording.late" });
    const credential = (gateway.outbound(first.sessionId).filter((message) => message.type === "server.session_ready").at(-1)?.payload as { token: string }).token;
    let answer: (result: { commandId: string; status: "succeeded" }) => void = () => undefined;
    const result = new Promise<{ commandId: string; status: "succeeded" }>((resolve) => { answer = resolve; });
    vi.spyOn(gateway, "executeAction").mockImplementationOnce((() => ({ commandId: "command.late", message: {}, result })) as unknown as typeof gateway.executeAction);

    const action = bridge.executeAction(first.sessionId, { actionType: "late.action" });
    gateway.disconnect(first.sessionId);
    const second = gateway.connect();
    await gateway.receive(second.sessionId, clientMessage("client.hello", { clientId: "worker.late", clientType: "worker", token: credential }));
    for (let index = 0; index < 1_005; index += 1) gateway.disconnect(gateway.connect().sessionId);
    expect(gateway.snapshot().sessions.some((session) => session.sessionId === first.sessionId)).toBe(false);
    answer({ commandId: "command.late", status: "succeeded" });

    await expect(action).resolves.toMatchObject({ status: "succeeded" });
    const stored = await automationStudio.getRecordingSession("recording.late");
    expect(stored.timeline).toContainEqual(expect.objectContaining({ type: "action", actionType: "late.action" }));
  });
});

function clientMessage<TType extends ClientGatewayClientMessage["type"]>(
  type: TType,
  payload: Extract<ClientGatewayClientMessage, { type: TType }>["payload"]
): Extract<ClientGatewayClientMessage, { type: TType }> {
  return {
    id: `message.${Math.random().toString(36).slice(2)}`,
    type,
    protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION,
    timestamp: Date.now(),
    payload
  } as Extract<ClientGatewayClientMessage, { type: TType }>;
}
